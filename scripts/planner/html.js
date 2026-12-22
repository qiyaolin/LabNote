export const h = value => String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export const join = (list,render) => list.map(render).join('');
export const button = (key,label,kind='',extra='')=>`<button class="${kind}" data-act="${key}" ${extra}>${label}</button>`;
export const ordinal = i => String(i+1).padStart(2,'0');
