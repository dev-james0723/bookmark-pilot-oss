"""Bounded local acceptance probe for an already explicitly shared Obsidian window.
No screenshots/access units are persisted or transmitted. Stop if the existing
Bridge reports sharing stopped, changed mode, blocked content, or loss of readiness.
Run only with the owner's actual consent for the same selected window.
"""
import argparse, json, struct, subprocess, threading, time, urllib.request
from pathlib import Path

parser=argparse.ArgumentParser()
parser.add_argument("--binary",required=True,type=Path)
parser.add_argument("--window-id",required=True,type=int)
parser.add_argument("--owner-pid",required=True,type=int)
args=parser.parse_args()
binary=args.binary.resolve(strict=True)
def active():
    try:
        req=urllib.request.Request("http://127.0.0.1:27127/status",headers={"Origin":"http://localhost:3000"})
        with urllib.request.urlopen(req,timeout=1) as res:
            s=json.load(res)["nativeShare"]
        return s["active"] is True and s["scope"]=="window" and s["phase"]=="live" and not s.get("reason")
    except Exception:return False
if not active():raise SystemExit("Existing approved Obsidian share unavailable")
windows=json.loads(subprocess.check_output([str(binary),"--list-obsidian-windows",str(args.owner_pid)],text=True))["windows"]
if len(windows)!=1 or windows[0]["id"]!=args.window_id or windows[0]["pid"]!=args.owner_pid:
    raise SystemExit("Approved window identity changed or ambiguous")
proc=subprocess.Popen([str(binary),"--capture-window",str(args.window_id),str(args.owner_pid),"10"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
stop=threading.Event()
frames=[]
errors=[]
def exact(n):
    result=bytearray()
    while len(result)<n:
        chunk=proc.stdout.read(n-len(result))
        if not chunk:break
        result.extend(chunk)
    return bytes(result)
def read_frames():
    try:
        while not stop.is_set():
            prefix=exact(8)
            if not prefix:break
            if len(prefix)!=8:raise ValueError("truncated prefix")
            m,n=struct.unpack(">II",prefix)
            if not 2<=m<=2048 or not 5<=n<=2*1024*1024:raise ValueError("bad packet length")
            header=json.loads(exact(m))
            payload=exact(n)
            if len(payload)!=n or not payload.startswith(b"\0\0\0\1"):raise ValueError("invalid access unit")
            # Record statistics only. Never retain or output frame contents.
            frames.append((header["sequence"],header["width"],header["height"],header["keyframe"],header["capturedAt"],header["encodedAt"],len(payload),int(time.time()*1000)))
    except Exception as exc:errors.append(str(exc))
    finally:stop.set()
def check_share():
    while not stop.wait(.25):
        if not active():
            errors.append("consent or live share ended")
            try:proc.stdin.close()
            except Exception:pass
            stop.set()
            break
try:
    proc.stdin.write(b"START\n")
    proc.stdin.flush()
    reader=threading.Thread(target=read_frames,daemon=True);reader.start()
    guard=threading.Thread(target=check_share,daemon=True);guard.start()
    try:proc.wait(timeout=22)
    except subprocess.TimeoutExpired:
        proc.stdin.close();proc.terminate();proc.wait(timeout=5)
        errors.append("native probe timeout")
    reader.join(2)
finally:
    stop.set()
    try:proc.stdin.close()
    except Exception:pass
    if proc.poll() is None:proc.terminate();proc.wait(timeout=5)
stderr=proc.stderr.read().decode(errors="replace")
print("Native exit:",proc.returncode,"packet errors:",errors)
print("Native receipt:",stderr[-1000:])
if frames:
    def p95(v):
        v=sorted(v);return v[max(0,min(len(v)-1,(95*len(v)+99)//100-1))]
    print(json.dumps({
        "frames":len(frames),"dimensions":[frames[0][1],frames[0][2]],
        "keyframes":sum(x[3] for x in frames),
        "capture_callback_to_encode_p95_ms":p95([max(0,x[5]-x[4]) for x in frames]),
        "capture_callback_to_local_pipe_p95_ms":p95([max(0,x[7]-x[4]) for x in frames]),
        "capture_span_ms":frames[-1][4]-frames[0][4],
        "pixels_saved":False,"pixels_sent_outside_mac":False,
        "note":"Static/owner-driven window, not a sustained-motion FPS or browser latency test"
    }))
if proc.returncode!=0 or errors or not frames:raise SystemExit(1)
