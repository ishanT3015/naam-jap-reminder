// Isolated visual fixture: real app markup/scripts with in-memory practice data.
// Nothing in this preview reads or changes the user's localStorage.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const setup = `<base href="/">
<script>
(() => {
    const q = new URLSearchParams(location.search);
    const date = new Date();
    const day = date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
    const count = Math.max(0, Math.min(999999, Number(q.get('count')) || 64));
    const style = ['beads','simple'].includes(q.get('style')) ? q.get('style') : 'beads';
    const data = new Map([
        ['naamjaap_welcomed','1'],
        ['naamjaap',JSON.stringify({naam:'राम',malaStyle:style,dark:q.get('dark')==='1',vibration:false})],
        ['naamjaap_counter',JSON.stringify({date:day,count,malas:Math.floor(count/108)})]
    ]);
    Object.defineProperty(window,'localStorage',{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),clear:()=>data.clear()}});
    addEventListener('DOMContentLoaded',()=>setTimeout(()=>{
        window.app.switchPage('counter');
        document.body.dataset.qa = 'isolated-material-preview';
    },200));
})();
</script>`;
const html = fs.readFileSync(path.join(root,'index.html'),'utf8').replace('<head>','<head>'+setup);
fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
fs.writeFileSync(path.join(root,'artifacts/mala-preview.html'),html);
console.log('Created isolated material preview at /artifacts/mala-preview.html');
