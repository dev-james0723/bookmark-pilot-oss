import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import { ObsidianGraphClient } from '../../../app/(app)/graph/vault-graph-client';
import '../../../app/globals.css';
import '../../../app/secondary-workspace.css';
const id = new URLSearchParams(location.search).get('bookmark') || '';
function Fixture(){const [shown,setShown]=useState(true);return <main className="pilot-content"><section className="pilot-page graph-page"><h1>Obsidian 關係圖</h1><button onClick={()=>setShown(v=>!v)}>切換頁面</button>{shown&&<ObsidianGraphClient requestedPost={id}/>}</section></main>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
