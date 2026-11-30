const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const types = ['donor','funder','university','business','volunteer','other'];
const pillars = ['education','basic-needs','job-creation'];
const supportTypes = ['funding','student-projects','mentoring','expertise','in-kind'];
function text(value, name, max = 1000, required = true) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) throw Object.assign(new Error(`Check ${name}.`), { status: 400 });
  return value.trim();
}
function uuid(value) { if (!UUID.test(value || '')) throw Object.assign(new Error('Invalid record identifier.'), { status: 400 }); return value; }
function choice(value, choices, name) { if (!choices.includes(value)) throw Object.assign(new Error(`Choose a valid ${name}.`), { status: 400 }); return value; }
function list(value, allowed, name) {
  const items = [...new Set(Array.isArray(value) ? value : value ? [value] : [])];
  if (!items.length || items.some(x => !allowed.includes(x))) throw Object.assign(new Error(`Choose ${name}.`), { status: 400 });
  return items;
}
function number(value, name, { max = 1000000000, integer = false, optional = false } = {}) {
  if ((value === '' || value === undefined || value === null) && optional) return null;
  const n = Number(value);
  if (value === '' || value === undefined || value === null || !Number.isFinite(n) || n < 0 || n > max || (integer && !Number.isInteger(n))) throw Object.assign(new Error(`Check ${name}.`), { status: 400 });
  return n;
}
module.exports = { text, uuid, choice, list, number, types, pillars, supportTypes };
