// Mac app (mac.cjs): the bridge for its own connect page (mac-connect.html). The PC's page gets nothing
// from here: everything below only exists on file:// pages, and mac.cjs also ignores messages from anywhere else.
const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('unixMac', {
    onState: (cb) => ipcRenderer.on('mac:state', (_e, s) => cb(s)),
    retry: () => ipcRenderer.send('mac:retry'),
    findAgain: () => ipcRenderer.send('mac:findAgain'),
    pick: (pc) => ipcRenderer.send('mac:pick', pc),
    enter: (address) => ipcRenderer.invoke('mac:enter', address),
    open: (url) => ipcRenderer.send('mac:open', url),
  })
}
