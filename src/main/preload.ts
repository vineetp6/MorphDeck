import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('morphdeck', {
  isDesktop: true,
  chooseOutputDir: (): Promise<string | null> => ipcRenderer.invoke('morphdeck:choose-output-dir'),
  getOutputDir: (): Promise<string> => ipcRenderer.invoke('morphdeck:get-output-dir'),
  saveToOutputDir: (jobId: string): Promise<string> =>
    ipcRenderer.invoke('morphdeck:save-to-output-dir', jobId),
  showInFolder: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('morphdeck:show-in-folder', filePath),
});
