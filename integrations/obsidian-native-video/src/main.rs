// This test executable uses the pinned, MIT-licensed Glass VideoToolbox
// encoder. The only input is generated test pixels; there is no screen
// capture, input injection, socket, file-reading or remote-control service.
#![allow(dead_code)]
use anyhow::{Result, bail};
use std::{io::{self, Write}, ptr::{self,NonNull}, sync::{Arc,Mutex,atomic::AtomicBool}, time::{Instant,Duration}};
use objc2_core_foundation::CFRetained;
use objc2_core_media::CMTime;
use objc2_core_video::*;
#[path = "../vendor/glass/encode.rs"]
mod encode;
mod packet;
mod capture;
mod media {
    pub struct EncodedFrame {
        pub stream:u8,
        pub data:Vec<u8>,
        pub keyframe:bool,
        pub capture_us:u64,
        pub hevc:bool,
        pub refresh:bool,
    }
}
// Keep the upstream encoder isolated from the full Glass server and policy
// engine. The local benchmark runs at a fixed, explicitly selected rate.
mod rate {
    pub fn policy(_bps:u32,_text:bool,max_fps:u32)->(u32,u32){(max_fps.min(60),20)}
    pub fn sharp_policy(bps:u32,max_fps:u32)->(u32,u32){policy(bps,true,max_fps)}
}
fn picture(w:usize,h:usize,frame:usize)->Result<CFRetained<CVImageBuffer>> {
    let mut raw:*mut CVPixelBuffer=ptr::null_mut();
    let status=unsafe{CVPixelBufferCreate(None,w,h,u32::from_be_bytes(*b"420v"),None,NonNull::from(&mut raw))};
    if status!=0||raw.is_null(){bail!("pixel buffer creation failed: {status}")}
    let image=unsafe{CFRetained::from_raw(NonNull::new(raw).unwrap())};
    let status=unsafe{CVPixelBufferLockBaseAddress(&image,CVPixelBufferLockFlags(0))};
    if status!=0{bail!("pixel buffer lock failed: {status}")}
    let (y,ys)=(CVPixelBufferGetBaseAddressOfPlane(&image,0) as *mut u8,CVPixelBufferGetBytesPerRowOfPlane(&image,0));
    let (uv,uvs)=(CVPixelBufferGetBaseAddressOfPlane(&image,1) as *mut u8,CVPixelBufferGetBytesPerRowOfPlane(&image,1));
    if y.is_null()||uv.is_null(){unsafe{CVPixelBufferUnlockBaseAddress(&image,CVPixelBufferLockFlags(0))};bail!("pixel planes unavailable")}
    // Moving geometry and rows of high-contrast text-like strokes, with
    // static background. No personal information or real desktop pixels.
    for row in 0..h {
        let s=row+frame*3;
        let line=s/24;
        for x in 0..w {
            let moving=(x+frame*7)%w < w/5 && row > h/4 && row < h/2;
            let text=(s%24>=5 && s%24<=16) && x>24 && x<64+(line*97)%(w-80) && x%12<8;
            unsafe{*y.add(row*ys+x)=if moving{180}else if text{218}else{34};}
        }
    }
    for row in 0..h/2 {
        unsafe{std::ptr::write_bytes(uv.add(row*uvs),128,w);}
    }
    unsafe{CVPixelBufferUnlockBaseAddress(&image,CVPixelBufferLockFlags(0))};
    Ok(image)
}
fn main()->Result<()> {
    let args:Vec<_>=std::env::args().skip(1).collect();
    match args.as_slice(){
        [flag] if flag=="--permission-status"=>{println!("{}",serde_json::json!({"screenRecording":capture::permission()}));return Ok(())}
        [flag,pid] if flag=="--list-obsidian-windows"=>return capture::list(pid.parse()?),
        [flag,id,pid,seconds] if flag=="--capture-window"=>return capture::capture(id.parse()?,pid.parse()?,seconds.parse()?),
        [flag] if matches!(flag.as_str(),"--self-test"|"--fixture-annex-b"|"--fixture-packets")=>{},
        _=>bail!("usage: --self-test | --fixture-annex-b | --fixture-packets | --permission-status | --list-obsidian-windows PID | --capture-window WINDOW PID SECONDS (local START channel required)")
    }
    let fixture=args[0]=="--fixture-annex-b";
    let packets=args[0]=="--fixture-packets";
    let (w,h,fps,count)=(1920,1080,60u32,180usize);
    let start=Instant::now();
    let origin=start;
    let epoch=packet::wall_ms();
    let results=Arc::new(Mutex::new(Vec::<(bool,u64,usize)>::new()));
    let out=results.clone();
    let encoded=Arc::new(Mutex::new(Vec::<u8>::new()));
    let bytes=encoded.clone();
    let force=Arc::new(AtomicBool::new(true));
    let encoder=encode::Encoder::new(w,h,fps as i32,12_000_000,false,false,false,
        force.clone(),
        Arc::new(move|f:media::EncodedFrame|{
            let elapsed=origin.elapsed().as_micros() as u64;
            let mut metrics=out.lock().unwrap();
            metrics.push((f.keyframe,elapsed.saturating_sub(f.capture_us),f.data.len()));
            if fixture{bytes.lock().unwrap().extend_from_slice(&f.data);}
            if packets{if let Ok(p)=packet::packet(&f,metrics.len() as u64,w as u32,h as u32,f.capture_us,epoch+f.capture_us/1000){bytes.lock().unwrap().extend_from_slice(&p);}}
        }))?;
    let bench=Instant::now();
    for i in 0..count{
        // Generate pixels before timing submission, so this metric is encoder
        // latency only, not end-to-end capture or browser display latency.
        let image=picture(w as usize,h as usize,i)?;
        if i%60==0{force.store(true,std::sync::atomic::Ordering::Release);}
        let capture=start.elapsed().as_micros() as u64;
        encoder.encode(&image,unsafe{CMTime::new((i as i64)*1_000_000/(fps as i64),1_000_000)},capture,false);
        let due=bench+Duration::from_secs_f64((i+1) as f64/fps as f64);
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
    }
    encoder.flush();
    let total=bench.elapsed().as_secs_f64();
    let data=results.lock().unwrap();
    let mut latencies:Vec<_>=data.iter().map(|v|v.1).collect();
    latencies.sort_unstable();
    let p=|q:f64| latencies.get(((latencies.len() as f64*q).ceil() as usize).saturating_sub(1)).copied().unwrap_or(0) as f64/1000.0;
    let keyframes=data.iter().filter(|v|v.0).count();
    let receipt=serde_json::json!({"source":"synthetic pixels only","encoder":"pinned Glass VideoToolbox hardware required","width":w,"height":h,"requested_fps":fps,"submitted":count,"encoded":data.len(),"keyframes":keyframes,"elapsed_seconds":total,"encoded_fps":data.len() as f64/total,"encode_p50_ms":p(0.5),"encode_p95_ms":p(0.95),"total_bytes":data.iter().map(|v|v.2).sum::<usize>()});
    eprintln!("{receipt}");
    if data.len()<count*9/10||keyframes==0{bail!("hardware encode acceptance failed")}
    if fixture||packets{io::stdout().lock().write_all(&encoded.lock().unwrap())?;}
    Ok(())
}
