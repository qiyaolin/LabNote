// Local, static raster images only. wbTiff must be in the same scope.
const localRaster = (() => {
  const limit = 64 * 1024 * 1024;
  const invalid = () => { throw new Error('图像文件不完整或格式不正确。'); };
  const animated = () => { throw new Error('只支持静态图像，请先导出单帧。'); };
  function checkBytes(size) {
    if (!size) invalid();
    if (size > limit) throw new Error('图像文件超过 64 MiB 上限。');
  }
  function checkSize(w, h) {
    if (!w || !h || w > 16384 || h > 16384 || w*h > 16777216)
      throw new Error('图像尺寸无效或过大。单边最多 16384 像素，总计最多 16777216 像素。');
  }
  // Check compressed image dimensions before asking the browser to decode pixels.
  function inspect(bytes) {
    const view = new DataView(bytes.buffer);
    const n = bytes.length;
    const matches = (i, text) => {
      for (let j=0; j<text.length; j++) if (bytes[i+j] !== text.charCodeAt(j)) return false;
      return true;
    };
    if (matches(0, 'II') || matches(0, 'MM')) return 'tiff'; // validated by wbTiff
    if (matches(0, '\x89PNG\r\n\x1a\n')) {
      if (n < 33 || view.getUint32(8) !== 13 || !matches(12, 'IHDR')) invalid();
      checkSize(view.getUint32(16), view.getUint32(20));
      for (let p=33; p+12<=n;) {
        const length = view.getUint32(p);
        if (p + length + 12 > n) invalid();
        if (matches(p+4, 'acTL') || matches(p+4, 'fcTL') || matches(p+4, 'fdAT')) animated();
        if (matches(p+4, 'IEND')) return 'png';
        p += length + 12;
      }
      invalid();
    }
    if (matches(0, '\xff\xd8\xff')) {
      for (let p=2; p+3<n;) {
        if (bytes[p] !== 255) invalid();
        while (bytes[p] === 255) p++;
        const code = bytes[p++];
        if (p+2>n || code===0xda || code===0xd9) invalid();
        if (code===1 || (code>=0xd0 && code<=0xd7)) continue;
        const length = view.getUint16(p);
        if (length<2 || p+length>n) invalid();
        if (code>=0xc0 && code<=0xcf && ![0xc4,0xc8,0xcc].includes(code)) {
          if (length<8) invalid();
          checkSize(view.getUint16(p+5),view.getUint16(p+3));
          return 'jpeg';
        }
        p += length;
      }
      invalid();
    }
    if (matches(0, 'RIFF') && matches(8, 'WEBP')) {
      if (view.getUint32(4, true)+8 !== n) invalid();
      const u24 = p => view.getUint16(p,true) + bytes[p+2]*65536;
      let frame = false;
      for (let p=12; p+8<=n;) {
        const len = view.getUint32(p+4,true), start = p+8;
        if (start+len>n) invalid();
        if (matches(p,'ANIM') || matches(p,'ANMF')) animated();
        if (matches(p,'VP8X')) {
          if (len!==10) invalid();
          if (bytes[start]&2) animated();
          checkSize(u24(start+4)+1,u24(start+7)+1);
        } else if (matches(p,'VP8L')) {
          if (frame || len<5 || bytes[start]!==0x2f) invalid();
          const size = view.getUint32(start+1,true);
          checkSize((size&16383)+1,((size>>>14)&16383)+1);
          frame = true;
        } else if (matches(p,'VP8 ')) {
          if (frame || len<10 || !matches(start+3,'\x9d\x01\x2a')) invalid();
          checkSize(view.getUint16(start+6,true)&16383,view.getUint16(start+8,true)&16383);
          frame = true;
        }
        p = start+len+(len&1);
      }
      if (frame) return 'webp';
      invalid();
    }
    throw new Error('仅支持 PNG、JPEG、WebP 和单页 TIFF 图像。');
  }
  // Called only after wbTiff has validated the directory and supported tag types.
  function isGray16(bytes) {
    const v = new DataView(bytes.buffer), le = bytes[0]===73;
    const dir = v.getUint32(4,le), count = v.getUint16(dir,le);
    for (let i=0; i<count; i++) {
      const pos = dir+2+i*12;
      if (v.getUint16(pos,le)===258 && v.getUint32(pos+4,le)===1)
        return (v.getUint16(pos+2,le)===3 ? v.getUint16(pos+8,le) : v.getUint32(pos+8,le))===16;
    }
    return false;
  }
  function originalUrl(bytes, kind) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onerror = reader.onabort = () => reject(new Error('无法读取图像文件。'));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(new Blob([bytes], {type:'image/'+kind}));
    });
  }
  async function open(bytes,name,data) {
    checkBytes(bytes.length);
    const kind = inspect(bytes);
    if (data && !data.startsWith('data:image/'+kind+';base64,')) invalid();
    let preview, note = '';
    if (kind==='tiff') {
      preview = await wbTiff(bytes.buffer);
      if (isGray16(bytes)) note = '16 位 TIFF 按全量程线性映射为 8 位预览，原图保持不变。';
    } else if (kind==='png' && bytes[24]===16) {
      note = '原始 PNG 保留 16 位数据，标注画布使用 8 位预览。';
    }
    if (!data) data = await originalUrl(bytes,kind);
    const image = new Image();
    image.src = preview || data;
    try { await image.decode(); } catch { throw new Error('浏览器无法解码此图像。'); }
    const width = image.naturalWidth, height = image.naturalHeight;
    checkSize(width,height);
    return {src:{name,data},image,width,height,note};
  }
  async function read(file) {
    if (!(file instanceof Blob) || typeof file.name!=='string') invalid();
    checkBytes(file.size);
    let buffer;
    try { buffer = await file.arrayBuffer(); } catch { throw new Error('无法读取图像文件。'); }
    return open(new Uint8Array(buffer),file.name);
  }
  async function decode(src) {
    if (!src || typeof src.name!=='string' || typeof src.data!=='string') invalid();
    const prefix = /^data:image\/(?:png|jpeg|webp|tiff);base64,/.exec(src.data);
    if (!prefix) invalid();
    const raw = src.data.slice(prefix[0].length);
    if (raw.length > Math.ceil(limit / 3)*4) checkBytes(limit+1);
    if (raw.length%4 || /[^a-zA-Z0-9+/=]/.test(raw)) invalid();
    let bytes;
    try {
      if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(raw,{lastChunkHandling:'strict'});
      else {
        const bin = atob(raw);
        bytes = new Uint8Array(bin.length);
        for (let i=0; i<bin.length; i++) bytes[i]=bin.charCodeAt(i);
      }
    } catch { invalid(); }
    return open(bytes,src.name,src.data);
  }
  return {read,decode};
})();
async function readPicture(file) { return localRaster.read(file); }
async function decodePicture(src) { return localRaster.decode(src); }
