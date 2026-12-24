// State lines along a route, and a small celebration for each. borders.json comes from tools/make-borders.mjs.
/** code: [name, nickname, emoji] */
export const STATES = Object.fromEntries(`AL|Alabama|The Yellowhammer State|🐦
AR|Arkansas|The Natural State|💎
AZ|Arizona|The Grand Canyon State|🌵
CA|California|The Golden State|🐻
CO|Colorado|The Centennial State|🏔️
CT|Connecticut|The Constitution State|🐋
DC|Washington, D.C.|The nation's capital|🏛️
DE|Delaware|The First State|🥇
FL|Florida|The Sunshine State|🐊
GA|Georgia|The Peach State|🍑
IA|Iowa|The Hawkeye State|🌽
ID|Idaho|The Gem State|🥔
IL|Illinois|The Prairie State|🌾
IN|Indiana|The Hoosier State|🏁
KS|Kansas|The Sunflower State|🌻
KY|Kentucky|The Bluegrass State|🐎
LA|Louisiana|The Pelican State|🎷
MA|Massachusetts|The Bay State|🦞
MD|Maryland|The Old Line State|🦀
ME|Maine|The Pine Tree State|🌲
MI|Michigan|The Great Lakes State|🚗
MN|Minnesota|The Land of 10,000 Lakes|🛶
MO|Missouri|The Show-Me State|🫏
MS|Mississippi|The Magnolia State|🌸
MT|Montana|Big Sky Country|🦬
NC|North Carolina|The Tar Heel State|✈️
ND|North Dakota|The Peace Garden State|🕊️
NE|Nebraska|The Cornhusker State|🌽
NH|New Hampshire|The Granite State|🪨
NJ|New Jersey|The Garden State|🍅
NM|New Mexico|The Land of Enchantment|🌶️
NV|Nevada|The Silver State|🎰
NY|New York|The Empire State|🗽
OH|Ohio|The Buckeye State|🎢
OK|Oklahoma|The Sooner State|🤠
OR|Oregon|The Beaver State|🦫
PA|Pennsylvania|The Keystone State|🔔
RI|Rhode Island|The Ocean State|⛵
SC|South Carolina|The Palmetto State|🌴
SD|South Dakota|The Mount Rushmore State|🗿
TN|Tennessee|The Volunteer State|🎸
TX|Texas|The Lone Star State|⭐
UT|Utah|The Beehive State|🐝
VA|Virginia|The Old Dominion|🏰
VT|Vermont|The Green Mountain State|🍁
WA|Washington|The Evergreen State|🍎
WI|Wisconsin|America's Dairyland|🧀
WV|West Virginia|The Mountain State|⛰️
WY|Wyoming|The Cowboy State|🦌`.split('\n').map(l => { const [k, ...v] = l.split('|'); return [k, v]; }));
const CELL = 0.25, cells = (a, b, fn) => { for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) fn(`${x},${y}`); };
/** borders.json, sorted into squares so a long route checks only the lines near it. */
export function index(raw) {
  const grid = new Map(); let id = 0;
  for (const [left, right, f] of raw) for (let i = 2; i < f.length; i += 2) { const s = { id: id++, left, right, a: [f[i - 2], f[i - 1]], b: [f[i], f[i + 1]] }; cells(s.a, s.b, k => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }); }
  return grid;
}
/** [{d, into, from}] in driving order. Clipping a corner of a state for under a mile and a half doesn't count. */
export function crossings(route, grid) {
  const { coords: c, cumD } = route, all = [];
  for (let i = 1; i < c.length; i++) {
    const p = c[i - 1], q = c[i], seen = new Set();
    cells(p, q, k => { for (const s of grid.get(k) ?? []) {
      if (seen.has(s.id)) continue; seen.add(s.id);
      const rx = q[0] - p[0], ry = q[1] - p[1], sx = s.b[0] - s.a[0], sy = s.b[1] - s.a[1], z = rx * sy - ry * sx; if (!z) continue;
      const t = ((s.a[0] - p[0]) * sy - (s.a[1] - p[1]) * sx) / z, u = ((s.a[0] - p[0]) * ry - (s.a[1] - p[1]) * rx) / z; if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
      const left = sx * ry - sy * rx > 0; all.push({ d: cumD[i - 1] + t * (cumD[i] - cumD[i - 1]), into: left ? s.left : s.right, from: left ? s.right : s.left });
    } });
  }
  const out = [];
  for (const x of all.sort((a, b) => a.d - b.d)) { const last = out.at(-1); if (last && last.from === x.into && last.into === x.from && x.d - last.d < 2400) out.pop(); else if (last?.into !== x.into) out.push(x); }
  return out;
}
