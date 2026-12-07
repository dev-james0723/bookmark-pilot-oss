// Local video-only framing. H.264 Annex B access units are not independent
// images: consumers must discard deltas after a sequence gap until a key.
use anyhow::{Result,bail};
use std::io::Write;
pub const MAX_AU:usize=4*1024*1024;
pub const MAX_HEADER:usize=2048;
pub fn wall_ms()->u64{
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}
pub fn packet(frame:&crate::media::EncodedFrame,seq:u64,width:u32,height:u32,pts_us:u64,captured_ms:u64)->Result<Vec<u8>>{
    if frame.hevc||frame.data.len()<5||frame.data.len()>MAX_AU||!frame.data.starts_with(&[0,0,0,1]){bail!("invalid access unit")}
    let header=serde_json::to_vec(&serde_json::json!({
        "version":1,"sequence":seq,"width":width,"height":height,"keyframe":frame.keyframe,
        "timestampUs":pts_us,"capturedAt":captured_ms,"encodedAt":wall_ms()
    }))?;
    if header.len()>MAX_HEADER{bail!("invalid header")}
    let mut out=Vec::with_capacity(8+header.len()+frame.data.len());
    out.write_all(&(header.len() as u32).to_be_bytes())?;
    out.write_all(&(frame.data.len() as u32).to_be_bytes())?;
    out.write_all(&header)?;
    out.write_all(&frame.data)?;
    Ok(out)
}
