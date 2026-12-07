// Local scripted integration fixture. No auth bypass in the app, no remote stores or paid calls.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
const root=process.cwd();let runtime;
const server=await createServer({configFile:false,root:resolve(root,'tests/browser/agent-x-fixture'),
  resolve:{alias:{'next/navigation':resolve(root,'tests/browser/agent-x-fixture/navigation.ts'),'next/link':resolve(root,'tests/browser/agent-x-fixture/link.tsx')}},
  plugins:[react(),{name:'agent-x-fixture-api',configureServer(server){server.middlewares.use(async(req,res,next)=>{
    if(req.url?.startsWith('/api/x/connect?')) {res.statusCode=302;res.setHeader('Location','/library?ask-x=1&x=connected');res.end();return;}
    if(!req.url?.startsWith('/api/agent-x/'))return next();
    try{runtime ||=await server.ssrLoadModule(resolve(root,'tests/browser/agent-x-fixture/runtime.ts'));
      let raw='';for await(const chunk of req)raw+=chunk;
      const data=await runtime.handle(new URL(req.url,'http://127.0.0.1').pathname,req.method,raw?JSON.parse(raw):undefined);
      res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data));
    }catch{res.statusCode=500;res.end(JSON.stringify({error:'fixture-failed'}));}
  });}}],server:{host:'127.0.0.1',port:Number(process.env.AGENT_X_TEST_PORT||4327),strictPort:true,fs:{allow:[root]}}});
await server.listen();
process.on('SIGINT',()=>void server.close().then(()=>process.exit()));process.on('SIGTERM',()=>void server.close().then(()=>process.exit()));
