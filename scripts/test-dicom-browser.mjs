import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const server=await createServer({configFile:false,root,resolve:{alias:{'@':root}},esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:5178,strictPort:true}});
await server.listen();
console.log('Synthetic DICOM browser harness: http://127.0.0.1:5178/tests/dicom-browser.html');
const stop=async()=>{await server.close();process.exit(0);};
process.once('SIGINT',stop);process.once('SIGTERM',stop);
