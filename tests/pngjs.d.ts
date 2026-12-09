// pngjs 无类型声明，测试里只需要同步读取。
declare module 'pngjs' {
  export class PNG {
    width: number;
    height: number;
    data: Buffer;
    static sync: {
      read(buf: Buffer): PNG;
    };
  }
}
