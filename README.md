# ME MEET — السبورة التعاونية (وحدة مستقلة)

سبورة تعاونية لحظية تُركَّب داخل ME MEET كوحدة JS/CSS مستقلة.
بدون اعتماديات، بدون build step، بدون أي خدمة مدفوعة أو مفتاح API.

- النسخة: **1.0.0**
- الرخصة: **MIT** — الكود ملك ميس منة بالكامل
- التجربة الحية: `https://missmenna.github.io/me-meet-whiteboard/`
- المستودع: `https://github.com/missmenna/me-meet-whiteboard`

## الملفات

| ملف | وظيفته | لازم في ME MEET؟ |
|-----|--------|------------------|
| `meet-whiteboard.js` | المحرك + الواجهة + التزامن (84KB غير مضغوط) | ✅ |
| `meet-whiteboard.css` | التنسيق بهوية ME MEET | ✅ |
| `index.html` | صفحة عرض/تجربة مستقلة | ❌ (للتجربة فقط) |
| `peerjs.min.js` | وسيط PeerJS المجاني للتجربة بين جهازين | ❌ |

## التركيب في ME MEET (٣ خطوات)

```html
<link rel="stylesheet" href="vendor/meet-whiteboard/meet-whiteboard.css" />
<div id="whiteboard"></div>
<script src="vendor/meet-whiteboard/meet-whiteboard.js"></script>
<script>
  const wb = MeetWhiteboard.create({
    container: '#whiteboard',
    room: meetingId,                       // غرفة الاجتماع = غرفة السبورة
    user: { id: participantId, name: displayName, color: '#A64DFF' },
    transport: MeetWhiteboard.transports.bridge({
      send:      (msg) => meeting.broadcast('whiteboard', msg),
      subscribe: (cb)  => meeting.on('whiteboard', cb)
    }),
    persist: true,
    theme: 'light'
  });
</script>
```

`meeting.broadcast` و`meeting.on` هما أي دالتين عندك في محرك الاجتماع:
كل اللي محتاجينه إن أي رسالة JSON توصل لكل المشاركين في نفس الغرفة.
لو عندك `RTCDataChannel` جاهز، ابعت على كل القنوات واستقبل منها:

```js
const transport = MeetWhiteboard.transports.bridge({
  send: (msg) => Object.values(dataChannels).forEach(ch => ch.readyState === 'open' && ch.send(JSON.stringify(msg))),
  subscribe: (cb) => { onDataChannelMessage = (raw) => cb(JSON.parse(raw)); return () => { onDataChannelMessage = null; }; }
});
```

## قنوات التزامن الجاهزة

| القناة | الاستخدام | تكلفة |
|--------|-----------|-------|
| `transports.bridge({send, subscribe})` | **داخل ME MEET** — على قنوات الاجتماع | صفر |
| `transports.local(room)` | تابات على نفس الجهاز (BroadcastChannel) | صفر |
| `transports.ws(url, room)` | سيرفر WebSocket خاص (لو أضفت واحد) | حسب السيرفر |
| `transports.peerjs(room, {role})` | تجربة بين جهازين عبر وسيط PeerJS العام | صفر (بدون حساب) |

## الواجهة البرمجية

```js
wb.setTool('pen'|'select'|'eraser'|'line'|'arrow'|'rect'|'ellipse'|'triangle'|'text'|'pan')
wb.setColor('#7018D8'); wb.setWidth(4); wb.setReadOnly(true); wb.setTheme('dark')
wb.undo(); wb.redo(); wb.clear(true); wb.fit(); wb.zoom(1.25)
wb.getObjects(); wb.toJSON(); wb.loadJSON(data, true); wb.exportPNG(); wb.exportJSON()
wb.getPeerCount(); wb.stats(); wb.destroy()
wb.on('change'|'saved'|'status'|'select'|'tool'|'history', fn)
```

`setReadOnly(true)` للطلاب اللي بيتفرجوا بس — بيخفي أدوات التعديل ويسيب التمرير والتكبير.

## التزامن

- كل عنصر ليه `id` و`v` (رقم نسخة). التعارض بيتحل بالأحدث نسخة.
- اللي داخل جديد بيبعت `hello`، وأقدم مشارك في الغرفة بيبعتله `snapshot` كامل.
- نبضة كل ٥ ثواني؛ المشارك اللي بيغيب ١٦ ثانية بيتشال من الحضور.
- مؤشرات المشاركين بتتبعت كل ٧٠ms (throttled).
- الحفظ التلقائي في `localStorage` بمفتاح `memmet.wb.<room>` بعد ٥٠٠ms من آخر تعديل.

## تنازلات معروفة

1. الممحاة بتحذف العنصر كامل (مش ممحاة بكسل).
2. مفيش ضغط بالقلم (pressure) ولا تدوير للأشكال.
3. تحرير النص في صندوق فوق الكانفس، مش تحرير مباشر على الكانفس.
4. الحد الأقصى للعناصر عمليًا في حدود آلاف قليلة قبل ما يبدأ الأداء يقل.
5. `peerjs` قناة عرض فقط؛ في ME MEET استخدمي `bridge`.

## التطوير والاختبار

```
node _lab/test_all.js     # رسم/أشكال/نص/لمس + تابين متزامنين
node _lab/test_p2p.js     # متصفحين منفصلين عبر WebRTC
```
(السكربتات بتشغّل Chrome headless محلي وتاخد سكرين شوت.)
