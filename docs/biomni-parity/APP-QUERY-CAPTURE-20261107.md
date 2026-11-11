# app.query capture — 2026-11-07

Use this in the top-level Biomni/Atlas page, after the app iframe exists.

1. Open DevTools Console on the top page.
2. Paste the script below.
3. Exercise the app:
   - dashboard disease change
   - open APP target profile
   - open MJFF dashboard/profile
4. Click **Download app.query capture**.
5. Send `app-query-capture-*.json`.

```js
(() => {
  const iframe = document.querySelector('iframe');
  if (!iframe) {
    console.error('No iframe found');
    return;
  }
  const frameWindow = iframe.contentWindow;
  const events = [];
  const original = frameWindow.parent.postMessage.bind(frameWindow.parent);

  frameWindow.parent.postMessage = (...args) => {
    const message = args[0];
    if (message && (message.type === 'phylo-app-request' || message.type === 'phylo-app-command')) {
      events.push({ direction: 'request', at: new Date().toISOString(), message });
    }
    return original(...args);
  };

  frameWindow.addEventListener('message', (event) => {
    const message = event.data;
    if (message && (message.type === 'phylo-app-response' || message.type === 'phylo-app-command-result')) {
      events.push({ direction: 'response', at: new Date().toISOString(), message });
    }
  });

  const button = document.createElement('button');
  button.textContent = 'Download app.query capture';
  Object.assign(button.style, {
    position: 'fixed', right: '16px', bottom: '16px', zIndex: 2147483647,
    padding: '10px 14px', background: '#111', color: '#fff',
    border: '0', borderRadius: '8px', cursor: 'pointer', font: '13px sans-serif',
  });
  button.onclick = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `app-query-capture-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  document.body.appendChild(button);
  console.log('app.query capture installed; events:', events.length);
})();
```

The captured file is an array of request/response messages. Keep the SQL in
`message.payload.sql` and the response body in `message.data`.
