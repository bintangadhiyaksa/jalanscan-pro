/**
 * Penulis ZIP mandiri (metode simpan, tanpa kompresi).
 *
 * Isi ekspor didominasi JPEG dan CSV yang sudah ringkas; deflate hanya menambah
 * beban tanpa banyak faedah. Menuliskan ZIP sendiri menghindari satu dependensi
 * dan menjaga seluruh berkas keluaran dapat diaudit baris demi baris.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface Entry {
  nameBytes: Uint8Array;
  data: Uint8Array;
  crc: number;
  offset: number;
}

/** Bagian dari tanggal DOS untuk penanda waktu berkas ZIP. */
function dosDateTime(d: Date): { time: number; date: number } {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export class ZipWriter {
  private entries: Entry[] = [];
  private chunks: Uint8Array[] = [];
  private offset = 0;
  private readonly enc = new TextEncoder();
  private readonly when = new Date();

  private push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.offset += bytes.length;
  }

  add(name: string, data: Uint8Array | string): void {
    const bytes = typeof data === "string" ? this.enc.encode(data) : data;
    const nameBytes = this.enc.encode(name);
    const crc = crc32(bytes);
    const entry: Entry = { nameBytes, data: bytes, crc, offset: this.offset };
    this.entries.push(entry);

    const { time, date } = dosDateTime(this.when);
    const header = new Uint8Array(30);
    const dv = new DataView(header.buffer);
    dv.setUint32(0, 0x04034b50, true); // tanda kepala lokal
    dv.setUint16(4, 20, true); // versi
    dv.setUint16(6, 0x0800, true); // bendera: nama UTF-8
    dv.setUint16(8, 0, true); // metode: simpan
    dv.setUint16(10, time, true);
    dv.setUint16(12, date, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, bytes.length, true); // ukuran terkompresi
    dv.setUint32(22, bytes.length, true); // ukuran asli
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true); // panjang tambahan

    this.push(header);
    this.push(nameBytes);
    this.push(bytes);
  }

  /** Menuntaskan arsip dan mengembalikan Blob ZIP. */
  finish(): Blob {
    const dirStart = this.offset;
    const { time, date } = dosDateTime(this.when);

    for (const e of this.entries) {
      const rec = new Uint8Array(46);
      const dv = new DataView(rec.buffer);
      dv.setUint32(0, 0x02014b50, true); // kepala direktori pusat
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, time, true);
      dv.setUint16(14, date, true);
      dv.setUint32(16, e.crc, true);
      dv.setUint32(20, e.data.length, true);
      dv.setUint32(24, e.data.length, true);
      dv.setUint16(28, e.nameBytes.length, true);
      dv.setUint32(42, e.offset, true);
      this.push(rec);
      this.push(e.nameBytes);
    }

    const dirSize = this.offset - dirStart;
    const end = new Uint8Array(22);
    const dv = new DataView(end.buffer);
    dv.setUint32(0, 0x06054b50, true); // penutup direktori pusat
    dv.setUint16(8, this.entries.length, true);
    dv.setUint16(10, this.entries.length, true);
    dv.setUint32(12, dirSize, true);
    dv.setUint32(16, dirStart, true);
    this.push(end);

    return new Blob(this.chunks as BlobPart[], { type: "application/zip" });
  }
}
