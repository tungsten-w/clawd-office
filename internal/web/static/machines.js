'use strict';
// Colour and chemical symbol of each machine, shared by the office and the
// dialogue page.
// Each machine of the mesh gets a stable colour (badges, racks, desks).
// Fixed colours first (O red, Cl green, Ga violet), so a machine joining or
// leaving the mesh never reshuffles them; the others take the palette in order.
const FIXED_COLORS = { oxygen: '#e06c75', chlorine: '#a3be8c', gallium: '#c79bd8' };
const MACHINE_COLORS = ['#f0a35e', '#88c0d0', '#ebcb8b', '#7fb4d6', '#d8a0c0', '#8fbcbb'];
const machineColor = new Map(Object.entries(FIXED_COLORS));
let nextColor = 0;
function assignMachineColors(names) {
  [...names].sort().forEach((n) => { if (!machineColor.has(n)) machineColor.set(n, MACHINE_COLORS[nextColor++ % MACHINE_COLORS.length]); });
}
const colorOf = (name) => machineColor.get(name) || '#8d90a8';

// Machines are named after chemical elements; unknown names fall back to two
// letters.
const ELEMENTS = 'hydrogen helium lithium beryllium boron carbon nitrogen oxygen fluorine neon sodium magnesium aluminium silicon phosphorus sulfur chlorine argon potassium calcium scandium titanium vanadium chromium manganese iron cobalt nickel copper zinc gallium germanium arsenic selenium bromine krypton rubidium strontium yttrium zirconium niobium molybdenum technetium ruthenium rhodium palladium silver cadmium indium tin antimony tellurium iodine xenon caesium barium lanthanum cerium praseodymium neodymium promethium samarium europium gadolinium terbium dysprosium holmium erbium thulium ytterbium lutetium hafnium tantalum tungsten rhenium osmium iridium platinum gold mercury thallium lead bismuth polonium astatine radon francium radium actinium thorium protactinium uranium neptunium plutonium americium curium berkelium californium einsteinium fermium mendelevium nobelium lawrencium rutherfordium dubnium seaborgium bohrium hassium meitnerium darmstadtium roentgenium copernicium nihonium flerovium moscovium livermorium tennessine oganesson'.split(' ');
const SYMBOLS = 'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' ');
const ELEMENT_ALIASES = { aluminum: 'aluminium', cesium: 'caesium', sulphur: 'sulfur' };
function element(name) {
  let base = String(name || '').toLowerCase().split(/[^a-z]/)[0];
  base = ELEMENT_ALIASES[base] || base;
  const i = ELEMENTS.indexOf(base);
  if (i >= 0) return { symbol: SYMBOLS[i], number: i + 1 };
  const s = base.slice(0, 2);
  return { symbol: s ? s[0].toUpperCase() + s.slice(1).replace(/[^abcdefghiklmnoprstuvy]/g, '') : '?', number: 0 };
}
