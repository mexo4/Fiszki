declare module 'sql.js' {
  interface QueryExecResult {
    columns: string[];
    values: unknown[][];
  }
  interface SqlDatabase {
    exec(sql: string): QueryExecResult[];
    close(): void;
  }
  interface SqlJsStatic {
    Database: new (data?: Uint8Array) => SqlDatabase;
  }
  interface SqlJsConfig {
    locateFile?: (file: string) => string;
    wasmBinary?: ArrayBuffer;
  }
  export default function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>;
}
