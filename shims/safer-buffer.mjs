// Shim safer-buffer untuk Cloudflare Workers (ditambahkan di salinan deploy).
// safer-buffer asli memanggil buffer.hasOwnProperty() pada namespace
// node:buffer; di workerd namespace itu ber-prototype null sehingga
// hasOwnProperty tidak ada dan Worker crash 500 saat modul dimuat
// (cheerio -> encoding-sniffer -> iconv-lite -> safer-buffer).
// iconv-lite hanya memakai .Buffer, jadi cukup ekspor Buffer asli Node.
import { Buffer } from "node:buffer";

export { Buffer };
export default { Buffer };
