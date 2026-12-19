export interface MorphDeckBridge {
  isDesktop: true;
  chooseOutputDir(): Promise<string | null>;
  getOutputDir(): Promise<string>;
  saveToOutputDir(jobId: string): Promise<string>;
  showInFolder(path: string): Promise<void>;
}

declare global {
  interface Window {
    morphdeck?: MorphDeckBridge;
  }
}
