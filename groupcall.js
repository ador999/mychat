import { doc, getDoc, setDoc, deleteDoc, collection, addDoc, getDocs, onSnapshot, query, where, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
const MAX = 4;
let C = null;

export function watchGroupCall(db, gid, cb) {
  return onSnapshot(doc(db, "groupCalls", gid), s =>
    cb(s.exists() && s.data().active ? s.data() : null));
}

const send = (to, type, data) =>
  addDoc(C.sigs, { from: C.me, to, type, data: JSON.stringify(data), t: serverTimestamp() });

function tile(id, stream, muted) {
  let v = document.getElementById("gc_" + id);
  if (!v) {
    v = document.createElement("video");
    v.id = "gc_" + id;
    v.autoplay = true; v.playsInline = true; v.muted = !!muted;
    v.style.cssText = "width:100%;height:100%;object-fit:cover;background:#222;border-radius:12px";
    document.getElementById("gcGrid").appendChild(v);
  }
  v.srcObject = stream;
}

function makePeer(id) {
  const pc = new RTCPeerConnection(ICE);
  const p = { pc, queue: C.early[id] || [], ready: false };
  C.early[id] = [];
  C.peers[id] = p;
  C.stream.getTracks().forEach(t => pc.addTrack(t, C.stream));
  pc.onicecandidate = e => e.candidate && send(id, "candidate", e.candidate.toJSON());
  pc.ontrack = e => tile(id, e.streams[0]);
  return p;
}

const flush = p => { p.ready = true; p.queue.forEach(c => p.pc.addIceCandidate(c)); p.queue = []; };

async function callPeer(id) {
  const p = makePeer(id);
  const o = await p.pc.createOffer();
  await p.pc.setLocalDescription(o);
  send(id, "offer", { type: o.type, sdp: o.sdp });
}

async function onSignal(d) {
  const data = JSON.parse(d.data);
  let p = C.peers[d.from];
  if (d.type === "offer") {
    if (p) p.pc.close();
    p = makePeer(d.from);
    await p.pc.setRemoteDescription(data);
    flush(p);
    const a = await p.pc.createAnswer();
    await p.pc.setLocalDescription(a);
    send(d.from, "answer", { type: a.type, sdp: a.sdp });
  } else if (d.type === "answer" && p) {
    await p.pc.setRemoteDescription(data);
    flush(p);
  } else if (d.type === "candidate") {
    if (!p) (C.early[d.from] ||= []).push(data);
    else if (p.ready) p.pc.addIceCandidate(data);
    else p.queue.push(data);
  }
}

function buildUI(video) {
  const o = document.createElement("div");
  o.id = "gcOverlay";
  o.style.cssText = "position:fixed;inset:0;background:#111;z-index:9999;display:flex;flex-direction:column";
  o.innerHTML = `
    <div id="gcGrid" style="flex:1;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px"></div>
    <div style="display:flex;justify-content:center;gap:20px;padding:16px">
      <button id="gcMic" style="font-size:24px;width:56px;height:56px;border-radius:50%;border:0">🎤</button>
      <button id="gcCam" style="font-size:24px;width:56px;height:56px;border-radius:50%;border:0">📷</button>
      <button id="gcEnd" style="font-size:24px;width:56px;height:56px;border-radius:50%;border:0;background:#e53935;color:#fff">📞</button>
    </div>`;
  document.body.appendChild(o);
  document.getElementById("gcMic").onclick = e => {
    const t = C.stream.getAudioTracks()[0]; t.enabled = !t.enabled;
    e.target.textContent = t.enabled ? "🎤" : "🔇";
  };
  document.getElementById("gcCam").onclick = e => {
    const t = C.stream.getVideoTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; e.target.style.opacity = t.enabled ? 1 : .4;
  };
  document.getElementById("gcEnd").onclick = leaveGroupCall;
}

export async function joinGroupCall(db, auth, gid, video = true) {
  if (C) return;
  const me = auth.currentUser.uid;
  const base = doc(db, "groupCalls", gid);
  const parts = collection(base, "participants");
  const sigs = collection(base, "signals");

  const existing = (await getDocs(parts)).docs.map(d => d.id).filter(id => id !== me);
  if (existing.length >= MAX) { alert("কলে সর্বোচ্চ ৪ জন থাকতে পারবে"); return; }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
  } catch (e) { alert("মাইক/ক্যামেরার পারমিশন দিন"); return; }

  C = { me, base, sigs, stream, peers: {}, early: {}, unsubs: [] };
  buildUI(video);
  tile("me", stream, true);

  // আগের বাকি সিগন্যাল মুছে ফেলা
  const old = await getDocs(query(sigs, where("to", "==", me)));
  await Promise.all(old.docs.map(d => deleteDoc(d.ref)));

  if (!(await getDoc(base)).exists())
    await setDoc(base, { active: true, video, startedBy: me, startedAt: serverTimestamp() });

  // সিগন্যাল শোনা
  C.unsubs.push(onSnapshot(query(sigs, where("to", "==", me)), s =>
    s.docChanges().forEach(ch => {
      if (ch.type === "added") { onSignal(ch.doc.data()); deleteDoc(ch.doc.ref); }
    })));

  // কেউ বের হয়ে গেলে তার ভিডিও সরানো
  C.unsubs.push(onSnapshot(parts, s =>
    s.docChanges().forEach(ch => {
      if (ch.type === "removed" && C.peers[ch.doc.id]) {
        C.peers[ch.doc.id].pc.close();
        delete C.peers[ch.doc.id];
        document.getElementById("gc_" + ch.doc.id)?.remove();
      }
    })));

  await setDoc(doc(parts, me), { joinedAt: serverTimestamp() });
  for (const id of existing) callPeer(id);   // নতুন যে, সে-ই offer পাঠায়

  window.addEventListener("beforeunload", leaveGroupCall);
}

export async function leaveGroupCall() {
  if (!C) return;
  const c = C; C = null;
  c.unsubs.forEach(u => u());
  Object.values(c.peers).forEach(p => p.pc.close());
  c.stream.getTracks().forEach(t => t.stop());
  document.getElementById("gcOverlay")?.remove();
  try {
    await deleteDoc(doc(c.base, "participants", c.me));
    if ((await getDocs(collection(c.base, "participants"))).empty) await deleteDoc(c.base);
  } catch (e) {}
}
