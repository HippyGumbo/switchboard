import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ConnectionState, SwitchboardBridge } from '@sb/api-contract'

const bridge: SwitchboardBridge = {
  getState: () => ipcRenderer.invoke('engine:get-state'),
  onState: (cb) => {
    const listener = (_e: IpcRendererEvent, s: ConnectionState) => cb(s)
    ipcRenderer.on('engine:state', listener)
    return () => ipcRenderer.removeListener('engine:state', listener)
  },
  retry: () => ipcRenderer.send('engine:retry')
}

contextBridge.exposeInMainWorld('switchboard', bridge)
