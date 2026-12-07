// A narrowly scoped ScreenCaptureKit adapter. It never selects a display,
// never opens a network socket, and never sends input events. The original
// Glass MIT encoder is used without modification. A future local approval UI
// must own the exact window selection; this CLI is intentionally not an API
// exposed to a webpage.
use anyhow::{Result,Context,bail,anyhow};
use block2::RcBlock;
use dispatch2::{DispatchQueue,DispatchQueueAttr};
use objc2::{AllocAnyThread,DefinedClass,MainThreadMarker,define_class,msg_send};
use objc2_app_kit::{NSApplication,NSApplicationActivationPolicy};
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_core_media::{CMSampleBuffer,CMTime};
use objc2_foundation::{NSObject,NSObjectProtocol,NSError};
use objc2_screen_capture_kit::{SCShareableContent,SCWindow,SCContentFilter,SCStream,SCStreamConfiguration,SCStreamDelegate,SCStreamOutput,SCStreamOutputType};
use std::{sync::{Arc,mpsc,atomic::{AtomicBool,AtomicU64,Ordering}},time::{Duration,Instant},io::{self,Read,Write}};
use crate::{encode::Encoder,packet};

#[link(name="CoreGraphics",kind="framework")]
unsafe extern "C" { fn CGPreflightScreenCaptureAccess()->bool; }
pub fn permission()->bool{unsafe{CGPreflightScreenCaptureAccess()}}
fn content()->Result<Retained<SCShareableContent>>{
    // Checking permission is deliberately separate from requesting it.
    if !permission(){bail!("SCREEN_RECORDING_PERMISSION_REQUIRED")}
    let (tx,rx)=mpsc::channel();
    let cb=RcBlock::new(move|c:*mut SCShareableContent,e:*mut NSError|{
        let result=if c.is_null(){Err(match unsafe{e.as_ref()}{Some(v)=>anyhow!("ScreenCaptureKit: {}",v.localizedDescription()),None=>anyhow!("no content")})}
        else{unsafe{Retained::retain(c)}.context("missing content")};
        let _=tx.send(result);
    });
    unsafe{SCShareableContent::getShareableContentWithCompletionHandler(&cb)};
    rx.recv_timeout(Duration::from_secs(8)).context("ScreenCaptureKit unavailable")?
}
fn belongs(w:&SCWindow,pid:i32)->bool{
    if unsafe{w.windowLayer()}!=0||!unsafe{w.isOnScreen()}{return false}
    let Some(app)=(unsafe{w.owningApplication()})else{return false};
    let frame=unsafe{w.frame()};
    (unsafe{app.processID()})==pid && unsafe{app.bundleIdentifier()}.to_string()=="md.obsidian" &&
        frame.size.width>=200.0 && frame.size.height>=150.0
}
pub fn list(pid:i32)->Result<()>{
    if pid<=1{bail!("invalid process id")}
    let items=content()?;
    let mut windows=Vec::new();
    for w in unsafe{items.windows()}.iter(){
        if !belongs(&w,pid){continue}
        let bounds=unsafe{w.frame()};
        // Only the requested Obsidian process. Do not enumerate other apps.
        windows.push(serde_json::json!({"id":unsafe{w.windowID()},"pid":pid,"x":bounds.origin.x,"y":bounds.origin.y,"width":bounds.size.width,"height":bounds.size.height}));
    }
    println!("{}",serde_json::json!({"windows":windows}));
    Ok(())
}
struct State{
    encoder:Arc<Encoder>,stop:Arc<AtomicBool>,seq:AtomicU64,clock:Instant
}
struct Ivars{state:Arc<State>}
define_class!(
    #[unsafe(super(NSObject))]
    #[name="BookmarkPilotVideoOutput"]
    #[ivars=Ivars]
    struct Output;
    unsafe impl NSObjectProtocol for Output{}
    unsafe impl SCStreamOutput for Output{
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        unsafe fn sample(&self,_s:&SCStream,s:&CMSampleBuffer,kind:SCStreamOutputType){
            if kind!=SCStreamOutputType::Screen{return}
            let st=&self.ivars().state;
            if st.stop.load(Ordering::Acquire){return}
            let Some(image)= (unsafe{s.image_buffer()}) else{return};
            let pts=unsafe{s.presentation_time_stamp()};
            let n=st.seq.fetch_add(1,Ordering::Relaxed);
            let us=st.clock.elapsed().as_micros() as u64;
            // Preserve native PTS; capturedAt describes arrival of the capture
            // callback, not photon-to-photon display latency.
            let _=n;
            st.encoder.encode(&image,pts,us,false);
        }
    }
    unsafe impl SCStreamDelegate for Output{
        #[unsafe(method(stream:didStopWithError:))]
        unsafe fn stopped(&self,_s:&SCStream,_err:&NSError){
            // User/system stop is terminal. Do not restart automatically.
            self.ivars().state.stop.store(true,Ordering::Release);
        }
    }
);
impl Output{
    fn new(state:Arc<State>)->Retained<Self>{
        let this=Self::alloc().set_ivars(Ivars{state});
        unsafe{msg_send![super(this),init]}
    }
}
pub fn capture(id:u32,pid:i32,seconds:u64)->Result<()>{
    if pid<=1||id==0||!(1..=600).contains(&seconds){bail!("invalid capture selection")}
    if !permission(){bail!("SCREEN_RECORDING_PERMISSION_REQUIRED")}
    // A local controller must hold stdin open and send explicit START.
    // EOF, any subsequent command or pipe failure revokes the capture.
    let mut start=[0u8;6];
    io::stdin().lock().read_exact(&mut start).context("local approval channel not open")?;
    if &start!=b"START\n"{bail!("local approval missing")}
    // Initialize AppKit's window server connection on the main thread. No
    // activation, new window, system event or input permission is requested.
    let marker=MainThreadMarker::new().context("native capture requires main thread")?;
    let application=NSApplication::sharedApplication(marker);
    let initial=application.activationPolicy();
    if initial!=NSApplicationActivationPolicy::Prohibited {
        let changed=application.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
        if !changed||application.activationPolicy()!=NSApplicationActivationPolicy::Prohibited {
            bail!("cannot establish non-activating capture helper (initial={initial:?}, current={:?})",application.activationPolicy());
        }
    }
    if application.isActive(){bail!("capture helper unexpectedly active")}
    eprintln!("native helper activation policy: {:?}",application.activationPolicy());
    let items=content()?;
    let window=unsafe{items.windows()}.iter().find(|w|unsafe{w.windowID()}==id&&belongs(w,pid)).context("selected Obsidian window no longer available")?;
    let bounds=unsafe{window.frame()};
    // Capture at full native 2x Retina pixel density up to 4K (3840x2160) so
    // small Obsidian UI and Graph text stays razor-sharp without fractional downscaling.
    let scale=(3840.0/bounds.size.width).min(2160.0/bounds.size.height).min(2.0);
    let width=((bounds.size.width*scale).floor() as u32)&!1;
    let height=((bounds.size.height*scale).floor() as u32)&!1;
    if width<200||height<150{bail!("invalid capture size")}
    let bitrate=(((width as f64)*(height as f64))/(1920.0*1080.0)*24_000_000.0).clamp(20_000_000.0,40_000_000.0) as u32;
    let stop=Arc::new(AtomicBool::new(false));
    let revoked=stop.clone();
    std::thread::spawn(move||{let mut b=[0u8;1];let _=io::stdin().lock().read(&mut b);revoked.store(true,Ordering::Release);});
    let key=Arc::new(AtomicBool::new(true));
    let force=key.clone();
    let clock=Instant::now();
    let capture_epoch=packet::wall_ms();
    let send_count=Arc::new(AtomicU64::new(0));
    let count=send_count.clone();
    let discard=Arc::new(AtomicBool::new(true));
    let awaiting=discard.clone();
    let (tx,rx)=mpsc::sync_channel::<Vec<u8>>(3);
    let closed=stop.clone();
    let cb_stop=stop.clone();
    let writer=std::thread::spawn(move||{
        let mut output=io::stdout().lock();
        while !closed.load(Ordering::Acquire){
            match rx.recv_timeout(Duration::from_millis(50)){
                Ok(bytes)=>{if output.write_all(&bytes).and_then(|_|output.flush()).is_err(){closed.store(true,Ordering::Release);break;}}
                Err(mpsc::RecvTimeoutError::Timeout)=>{},
                Err(_)=>break
            }
        }
    });
    let enc=Arc::new(Encoder::new(width as i32,height as i32,60,bitrate as i32,false,false,false,key.clone(),
        Arc::new(move|f|{
            if cb_stop.load(Ordering::Acquire){return}
            let seq=count.fetch_add(1,Ordering::Relaxed)+1;
            if awaiting.load(Ordering::Acquire)&&!f.keyframe{force.store(true,Ordering::Release);return}
            let Ok(p)=packet::packet(&f,seq,width,height,f.capture_us,capture_epoch+f.capture_us/1000)else{return};
            if tx.try_send(p).is_err(){awaiting.store(true,Ordering::Release);force.store(true,Ordering::Release);}
            else if f.keyframe{awaiting.store(false,Ordering::Release);}
            // Bound recovery interval for a decoder joining or resetting.
            if seq%60==0{force.store(true,Ordering::Release);}
        }))?);
    enc.apply_policy(bitrate,60);
    let state=Arc::new(State{encoder:enc.clone(),stop:stop.clone(),seq:AtomicU64::new(0),clock});
    let output=Output::new(state.clone());
    let filter=unsafe{SCContentFilter::initWithDesktopIndependentWindow(SCContentFilter::alloc(),&window)};
    let config=unsafe{SCStreamConfiguration::new()};
    unsafe{
        config.setWidth(width as usize);config.setHeight(height as usize);
        config.setMinimumFrameInterval(CMTime::new(1,60));
        config.setPixelFormat(u32::from_be_bytes(*b"420v"));
        config.setQueueDepth(3);config.setShowsCursor(false);config.setCapturesAudio(false);
        config.setIgnoreShadowsSingleWindow(true);config.setIncludeChildWindows(false);
    }
    let queue=DispatchQueue::new("bp.single.window.capture",DispatchQueueAttr::SERIAL);
    let stream=unsafe{SCStream::initWithFilter_configuration_delegate(SCStream::alloc(),&filter,&config,Some(ProtocolObject::from_ref(&*output)))};
    unsafe{stream.addStreamOutput_type_sampleHandlerQueue_error(ProtocolObject::from_ref(&*output),SCStreamOutputType::Screen,Some(&queue))}
        .map_err(|e|anyhow!("addStreamOutput: {}",e.localizedDescription()))?;
    let (started_tx,started_rx)=mpsc::channel();
    let callback=RcBlock::new(move|e:*mut NSError|{let _=started_tx.send(unsafe{e.as_ref()}.map(|e|e.localizedDescription().to_string()));});
    unsafe{stream.startCaptureWithCompletionHandler(Some(&callback))};
    match started_rx.recv_timeout(Duration::from_secs(8)){
        Ok(None)=>{},
        other=>{stop.store(true,Ordering::Release);unsafe{stream.stopCaptureWithCompletionHandler(None)};bail!("capture start failed: {other:?}")}
    }
    let deadline=Instant::now()+Duration::from_secs(seconds);
    while !stop.load(Ordering::Acquire)&&Instant::now()<deadline{
        std::thread::sleep(Duration::from_millis(30));
    }
    stop.store(true,Ordering::Release);
    unsafe{stream.stopCaptureWithCompletionHandler(None)};
    enc.flush();
    drop(stream);drop(output);drop(state);drop(enc);
    // The local caller must keep reading the pipe. No automatic restart.
    // Process exit also releases a blocked stdout writer.
    if writer.is_finished(){let _=writer.join();}
    eprintln!("{}",serde_json::json!({"captured_window":id,"owner_pid":pid,"submitted":send_count.load(Ordering::Relaxed),"stopped":true}));
    Ok(())
}
