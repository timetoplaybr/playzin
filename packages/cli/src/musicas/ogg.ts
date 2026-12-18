/**
 * Empacota pacotes Opus num arquivo Ogg (RFC 7845), sem dependências: o cabeçalho OpusHead (com o atraso do
 * codificador, "pre-skip"), o OpusTags e as páginas de áudio com a posição (granule) certa. A última página diz onde
 * a música acaba, então o arquivo decodificado tem exatamente o tamanho da música (nem uma amostra a mais).
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC_TABLE[((c >>> 24) ^ b[i]) & 255]) >>> 0;
  return c;
}

/** Uma página Ogg com os pacotes inteiros (`flags`: 2 = primeira, 4 = última). */
function page(packets: Uint8Array[], granule: number, serial: number, seq: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  const size = packets.reduce((a, p) => a + p.length, 0);
  const b = new Uint8Array(27 + lacing.length + size);
  const dv = new DataView(b.buffer);
  b.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  b[5] = flags;
  dv.setBigInt64(6, BigInt(granule), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  b[26] = lacing.length;
  b.set(lacing, 27);
  let o = 27 + lacing.length;
  for (const p of packets) {
    b.set(p, o);
    o += p.length;
  }
  dv.setUint32(22, crc32(b), true);
  return b;
}

/** Quantas amostras (a 48 kHz) um pacote Opus decodifica (lido do byte TOC). */
export function opusPacketSamples(p: Uint8Array): number {
  if (!p.length) return 0;
  const config = p[0] >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const code = p[0] & 3;
  const frames = code === 0 ? 1 : code === 3 ? (p[1] ?? 0) & 63 : 2;
  return frame * frames;
}

/**
 * O arquivo .ogg: `packets` saídos do codificador (mono), `preSkip` = atraso do codificador (amostras a 48 kHz),
 * `samples` = tamanho da música (o que sobra depois disso é cortado na decodificação).
 */
export function oggOpus(packets: Uint8Array[], preSkip: number, samples: number, inputRate = 48000): Uint8Array {
  const head = new Uint8Array(19);
  const hv = new DataView(head.buffer);
  head.set(new TextEncoder().encode('OpusHead'), 0);
  head[8] = 1; // versão
  head[9] = 1; // canais
  hv.setUint16(10, preSkip, true);
  hv.setUint32(12, inputRate, true);
  const vendor = new TextEncoder().encode('playzin');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'), 0);
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const serial = 0x506c7a6e;
  const pages = [page([head], 0, serial, 0, 2), page([tags], 0, serial, 1, 0)];
  const end = preSkip + samples;
  let seq = 2;
  let granule = 0;
  let cur: Uint8Array[] = [];
  let lacing = 0;
  for (const p of packets) {
    if (granule >= end) break; // (pacotes inteiros depois do fim não precisam ir)
    const n = Math.floor(p.length / 255) + 1;
    if (cur.length && (lacing + n > 255 || cur.length >= 50)) {
      pages.push(page(cur, granule, serial, seq++, 0));
      cur = [];
      lacing = 0;
    }
    cur.push(p);
    lacing += n;
    granule += opusPacketSamples(p);
  }
  if (granule < end) throw new Error(`o codificador devolveu menos áudio que a música (${granule - preSkip} de ${samples} amostras)`);
  pages.push(page(cur, end, serial, seq, 4));
  const out = new Uint8Array(pages.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of pages) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
