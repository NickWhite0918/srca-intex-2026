// Run deliberately when adding interface wording. Only literal HTML text is registered;
// EJS expressions, attributes, form values, scripts and record data are never inferred as copy.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
function transform(source, surface) {
  let out = '', i = 0, inTag = false, quote = '', tag = '', ignored = [], tagStart=0;
  const excluded = new Set(['script', 'style', 'textarea', 'option', 'title', 'svg', 'code', 'pre']);
  const decode = s => s.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (all, key) => key[0] === '#' ? String.fromCodePoint(key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : Number(key.slice(1))) : ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'})[key.toLowerCase()]);
  while (i < source.length) {
    if (source.startsWith('<%', i)) {
      const end = source.indexOf('%>', i); if (end < 0) throw Error('Unclosed EJS tag');
      let token = source.slice(i, end + 2);
      if (!inTag && !ignored.length && token.startsWith('<%=')) {
        const expr = token.slice(3,-2).trim();
        if (/^t\('[a-z0-9-]+\.[a-z0-9-]+',/.test(expr)) token = '<%- ui' + expr.slice(1) + ' %>';
        else if (/^copy\[['"][a-z0-9-]+['"]\]\.[a-z0-9_]+$/.test(expr)) {
          const [,section,field] = expr.match(/^copy\[['"]([^'"]+)['"]\]\.([a-z0-9_]+)$/);
          token = `<%- inlineField(${JSON.stringify('page:'+section)}, ${JSON.stringify(field)}, ${expr}) %>`;
        } else if (/^content(?:\.[a-zA-Z_][\w]*|\[\d+\])+$/.test(expr)) token = `<%- inlineValue(${JSON.stringify(expr)}, ${expr}) %>`;
      }
      out += token; i = end + 2; continue;
    }
    if (!inTag && source.startsWith('<!--',i)) {
      const end = source.indexOf('-->',i); const next = end<0?source.length:end+3;out+=source.slice(i,next);i=next;continue;
    }
    const ch = source[i];
    if (!inTag && ch === '<') { inTag=true;tag='<';tagStart=out.length;out+=ch;i++;continue; }
    if (inTag) {
      out+=ch;tag+=ch;i++;
      if (quote) { if(ch===quote)quote=''; }
      else if (ch==='"'||ch==="'")quote=ch;
      else if(ch==='>') {
        if(!ignored.length)out=out.slice(0,tagStart)+out.slice(tagStart).replace(/(\s(?:aria-label|placeholder|title|alt)=)"([^"<%]+)"/g,(all,attribute,literal)=>{
          if(!/[\p{L}]/u.test(literal))return all;
          const text=decode(literal),key=surface+'.s-'+createHash('sha256').update(text).digest('hex').slice(0,12);
          return attribute+`"<%= t('${key}', ${JSON.stringify(text)}) %>"`;
        });
        const m=tag.match(/^<\s*(\/?)\s*([\w-]+)/);if(m&&excluded.has(m[2].toLowerCase())) {
          if(m[1]) {if(ignored.at(-1)===m[2].toLowerCase())ignored.pop();}
          else if(!tag.endsWith('/>'))ignored.push(m[2].toLowerCase());
        }
        inTag=false;
      }
      continue;
    }
    let end=i;while(end<source.length&&source[end]!=='<')end++;
    const literal=source.slice(i,end), trimmed=literal.trim();
    if (!ignored.length && /[\p{L}]/u.test(trimmed)) {
      const text=decode(trimmed), key=surface+'.s-'+createHash('sha256').update(text).digest('hex').slice(0,12);
      out+=literal.slice(0,literal.indexOf(trimmed))+`<%- ui('${key}', ${JSON.stringify(text)}) %>`+literal.slice(literal.indexOf(trimmed)+trimmed.length);
    } else out+=literal;
    i=end;
  }
  return out;
}
if(require.main===module){
 const root=path.join(__dirname,'../views');let count=0;
 function walk(dir){for(const file of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,file.name);if(file.isDirectory())walk(full);else if(file.name.endsWith('.ejs')&&!['edit-toolbar.ejs'].includes(file.name)){
  const relative=path.relative(root,full).replaceAll('\\','/');
  if(relative==='field.ejs')continue;
  const surface='ui-'+relative.replace(/\.ejs$/,'').replaceAll('/','-');const source=fs.readFileSync(full,'utf8');const next=transform(source,surface);if(next!==source){fs.writeFileSync(full,next);count++;}
 }}}
 walk(root);console.log('Registered literal wording in '+count+' templates.');
}
module.exports={transform};
