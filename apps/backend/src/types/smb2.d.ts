declare module "smb2" {
  export default class SMB2 {
    constructor(options: Record<string, unknown>);
    readdir(path: string, callback: (error: Error | null, files?: string[]) => void): void;
    stat(path: string, callback: (error: Error | null, info?: { isDirectory(): boolean; size: number; mtime?: Date }) => void): void;
    mkdir(path: string, callback: (error: Error | null) => void): void;
    unlink(path: string, callback: (error: Error | null) => void): void;
    rmdir(path: string, callback: (error: Error | null) => void): void;
    readFile(path: string, callback: (error: Error | null, data?: Buffer) => void): void;
    writeFile(path: string, data: Buffer, callback: (error: Error | null) => void): void;
    rename(source: string, destination: string, callback: (error: Error | null) => void): void;
    close(): void;
  }
}
