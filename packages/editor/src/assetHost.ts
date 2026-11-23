/** Application services used by image paste and native file drops. Paths are relative to the host's resource base. */
export interface EditorPasteHost {
  importImages?(files: File[]): Promise<string[]>;
  hasClipboardImages?(): boolean;
  importClipboardImages?(): Promise<string[]>;
  isEditBlocked?(): boolean;
  generation?(): number;
  trackActivity?(operation: () => Promise<void>): Promise<void>;
  onFilesCreated?(): void;
  onImageError?(): void;
  isNativeFileTransfer?(data: DataTransfer | null): boolean;
  onFileDragover?(supported: boolean): void;
  canDropFiles?(): boolean;
  onFileDrop?(): void;
}
