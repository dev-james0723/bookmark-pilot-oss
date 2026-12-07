/* eslint-disable @typescript-eslint/no-require-imports */
const {Plugin,PluginSettingTab,Setting,Notice,Modal,FileSystemAdapter,TFile}=require('obsidian');
const fs=require('node:fs');
const path=require('node:path');
const {selectApprovedWindow}=require('./native-video-host.cjs');
const {discover,normalizedOrigin,publicVaults,activeVaultKey}=require('./discovery.cjs');
const {createBridge,PORT}=require('./bridge.cjs');
const {confinedVault}=require('./scope.cjs');
const {createNativeView,activeGraphLeaf,appWindowDocument}=require('./native-view.cjs');
// Bundled modules receive this immutable build-time identity. Direct source
// loading deliberately reports unknown instead of reading a newer disk file.
const NATIVE_BUILD_ID=module.buildInfo?.buildId||null;
class PairModal extends Modal {
  constructor(app,code){super(app);this.code=code;}
  onOpen(){
    this.contentEl.createEl('h2',{text:'Pair Bookmark Pilot'});
    this.contentEl.createEl('p',{text:'Paste this single-use code into the Bookmark Pilot Graph page. It expires in five minutes.'});
    const field=this.contentEl.createEl('input',{type:'text',value:this.code});field.readOnly=true;field.select();
    new Setting(this.contentEl).addButton(b=>b.setButtonText('Copy pairing code').onClick(async()=>{await navigator.clipboard.writeText(this.code);new Notice('Pairing code copied.');}));
  }
  onClose(){this.contentEl.empty();}
}
class GraphShareModal extends Modal {
  constructor(app,confirm,scope='graph'){super(app);this.confirm=confirm;this.scope=scope;}
  onOpen(){
    this.contentEl.createEl('h2',{text:this.scope==='hardware'?'Share this Obsidian window with hardware video':this.scope==='window'?'Share this Obsidian window':'Share the actual Obsidian Graph View'});
    this.contentEl.createEl('p',{text:this.scope==='hardware'?'Share this exact Obsidian window with your paired local browser for up to 10 minutes using ScreenCaptureKit and H.264. Visible notes and sidebars are included; sensitive dialogs stop sharing. No system mouse or keyboard injection.':this.scope==='window'?'Share this Obsidian window, including visible notes and sidebars, with your paired Bookmark Pilot browser over the local connection. Graph controls, note navigation and scrolling are supported. Sensitive dialogs pause sharing. No desktop, other app, system input or persistent consent.':'The selected native Graph View may show titles and links from your whole vault. Your paired Bookmark Pilot browser receives only its locally captured Graph area. Pointer input is restricted to that Graph canvas and its native graph controls. Stop sharing at any time; consent is not persisted.'});
    new Setting(this.contentEl).addButton(b=>b.setButtonText(this.scope==='hardware'?'Approve hardware video for this window':this.scope==='window'?'Share this Obsidian window':'Share selected Graph View').setCta().onClick(()=>{this.close();void this.confirm();})).addButton(b=>b.setButtonText('Cancel').onClick(()=>this.close()));
  }
  onClose(){this.contentEl.empty();}
}
class BridgeSettings extends PluginSettingTab {
  constructor(app,plugin){super(app,plugin);this.plugin=plugin;}
  display(){
    const p=this.plugin,d=p.state,c=this.containerEl;c.empty();
    c.createEl('h2',{text:'Bookmark Pilot Bridge'});
    c.createEl('p',{text:'Only the Social Intelligence folders in this vault are shared with the paired website. Source posts stay read-only; only the explicitly marked synced annotation is sent back.'});
    new Setting(c).setName('Bookmark Pilot website origin').setDesc('Your own hosted or self-hosted Bookmark Pilot URL, without a path. Changing it requires reconnecting.').addText(t=>t.setValue(d.origin||'').onChange(value=>{p.pendingOrigin=value.trim();})).addButton(b=>b.setButtonText('Save origin').onClick(async()=>{
      try{
        const origin=normalizedOrigin(p.pendingOrigin||d.origin||'');
        if(d.workspace&&origin!==d.origin){new Notice('This vault is already bound to a workspace. Use a different vault for another instance.');return;}
        await p.stop();d.origin=origin;d.pairing=null;await p.persist();new Notice('Origin saved. Start bridge to connect.');this.display();
      }catch{new Notice('Enter a valid HTTPS origin or local development origin.');}
    }));
    new Setting(c).setName('Enable two-way synchronization').setDesc('Explicitly allow creation of Bookmark Pilot notes and synchronization of the marked annotation section. Existing handwritten notes are preserved.').addToggle(t=>t.setValue(!!d.syncAllowed).onChange(async v=>{d.syncAllowed=v;await p.persist();}));
    new Setting(c).setName('Start automatically').setDesc('Start the loopback bridge when this plugin loads. A valid, previously paired website can reconnect automatically.').addToggle(t=>t.setValue(!!d.autoStart).onChange(async v=>{d.autoStart=v;await p.persist();}));
    new Setting(c).setName('Start bridge and pair').setDesc('Opens a single-use code for the selected vault.').addButton(b=>b.setButtonText('Start / pair').setCta().onClick(()=>void p.pair()));
    new Setting(c).setName('Disconnect website').addButton(b=>b.setButtonText('Revoke pairing and stop').onClick(async()=>{await p.revoke();new Notice('Bookmark Pilot disconnected.');}));
    c.createEl('p',{text:p.bridge?'Bridge listening on this computer only (127.0.0.1:'+PORT+').':'Bridge is stopped.'});
  }
}
module.exports=class BookmarkPilotBridge extends Plugin {
  async onload(){
    this.runtime=Object.freeze({buildId:NATIVE_BUILD_ID,loadedAt:Date.now()});
    const saved=await this.loadData()||{};
    this.state={origin:'',syncAllowed:false,autoStart:false,workspace:null,pairing:null,entries:Object.create(null),...saved};
    this.state.entries=Object.assign(Object.create(null),saved.entries||{});
    this.pendingOrigin=this.state.origin;
    this.nativeView=createNativeView({workspace:this.app.workspace,doc:document,notify:message=>new Notice(message),openNote:(path,approvedDocument)=>this.openSharedNote(path,approvedDocument)});
    this.registerEvent(this.app.workspace.on('file-open',file=>this.nativeView.onFile(file)));
    this.addCommand({id:'share-native-graph',name:'Share active native Graph View with Bookmark Pilot',callback:()=>void this.shareGraph()});
    this.addCommand({id:'stop-native-graph',name:'Stop sharing Obsidian window or Graph View',callback:()=>this.nativeView.stop()});
    this.registerObsidianProtocolHandler('bookmark-pilot-share',()=>void this.shareGraph());
    this.addCommand({id:'share-native-window',name:'Share this Obsidian window with Bookmark Pilot',callback:()=>void this.shareGraph('window')});
    this.registerObsidianProtocolHandler('bookmark-pilot-share-window',()=>void this.shareGraph('window'));
    this.addCommand({id:'share-hardware-window',name:'Share this Obsidian window using native hardware video (experimental)',callback:()=>void this.shareHardwareWindow()});
    this.registerObsidianProtocolHandler('bookmark-pilot-share-hardware',()=>void this.shareHardwareWindow());
    this.addSettingTab(new BridgeSettings(this.app,this));
    this.addCommand({id:'pair',name:'Start bridge and pair website',callback:()=>void this.pair()});
    this.addCommand({id:'disconnect',name:'Revoke website connection',callback:()=>void this.revoke()});
    if(this.state.autoStart&&this.state.origin){try{await this.start();}catch{new Notice('Bookmark Pilot bridge could not start. Check its settings or another open vault.');}}
  }
  async persist(){await this.saveData(this.state);}
  async info(){
    const adapter=this.app.vault.adapter;
    if(!(adapter instanceof FileSystemAdapter))throw Error('DESKTOP_VAULT_REQUIRED');
    const root=fs.realpathSync(adapter.getBasePath());
    const vaults=publicVaults(discover(),root);
    if(!vaults.some(v=>v.active))vaults.push({id:activeVaultKey(root),name:this.app.vault.getName(),active:true});
    return {version:1,activeVault:this.app.vault.getName(),vaults,syncAllowed:!!this.state.syncAllowed};
  }
  async start(){
    if(this.bridge)return;
    const adapter=this.app.vault.adapter;
    if(!(adapter instanceof FileSystemAdapter))throw Error('DESKTOP_VAULT_REQUIRED');
    const vault=confinedVault(this.app.vault,adapter.getBasePath());
    const bridge=createBridge({vault,cache:this.app.metadataCache,data:this.state,save:()=>this.persist(),info:()=>this.info(),nativeView:this.nativeView,runtime:this.runtime});
    await bridge.listen();this.bridge=bridge;
  }
  async openSharedNote(path,approvedDocument){
    if(typeof path!=='string'||!path.endsWith('.md')||path.startsWith('/')||path.split('/').some(v=>v==='..'||v==='.')||path.includes('\\'))throw Error('INVALID_SHARED_NOTE');
    const file=this.app.vault.getAbstractFileByPath(path);
    if(!(file instanceof TFile)||file.extension!=='md')throw Error('SHARED_NOTE_UNAVAILABLE');
    const workspace=this.app.workspace;
    // Do not create a new window or send a filesystem path to another app.
    // Prefer a main workspace (rootSplit) leaf in the approved window so file
    // explorer clicks never overwrite a sidebar pane.
    const candidates=[workspace.getMostRecentLeaf?.(workspace.rootSplit),workspace.getMostRecentLeaf?.(),workspace.activeLeaf].filter(Boolean);
    const inDoc=candidates.filter(leaf=>leaf?.view?.containerEl?.ownerDocument===approvedDocument&&typeof leaf.openFile==='function');
    const target=inDoc.find(leaf=>!workspace.rootSplit||typeof leaf.getRoot!=='function'||leaf.getRoot()===workspace.rootSplit)||inDoc[0];
    if(!target)throw Error('APP_WINDOW_LEAF_UNAVAILABLE');
    await target.openFile(file,{active:true});
    const opened=target.view?.file;
    if(opened?.path!==file.path||target.view?.containerEl?.ownerDocument!==approvedDocument)throw Error('NOTE_OPEN_UNVERIFIED');
    this.nativeView.onFile(opened);
  }
  async shareGraph(scope='graph'){
    if(!this.state.pairing||this.state.pairing.expires<=Date.now()){new Notice('Pair your Bookmark Pilot website first.');return;}
    const chosen=scope==='graph'?activeGraphLeaf(this.app.workspace):null;
    const selectedDocument=scope==='window'?appWindowDocument(this.app.workspace,document):null;
    if(scope==='graph'&&!chosen){this.nativeView.failure('select-one-graph');new Notice('Select exactly one visible Graph View first.');return;}
    if(scope==='window'&&!selectedDocument){this.nativeView.failure('window-unavailable');new Notice('Open the Obsidian workspace window first.');return;}
    new GraphShareModal(this.app,async()=>{try{await this.start();await this.nativeView.start(chosen,scope,selectedDocument);}catch{new Notice(scope==='window'?'Obsidian window sharing could not start. Keep the approved workspace open.':'Native Graph View is unavailable. Open the actual Graph View and select it first.');}},scope).open();
  }
  async shareHardwareWindow(){
    if(!this.state.pairing||this.state.pairing.expires<=Date.now()){new Notice('Pair your Bookmark Pilot website first.');return;}
    const selected=appWindowDocument(this.app.workspace,document);
    if(!selected){new Notice('Open the Obsidian workspace window first.');return;}
    new GraphShareModal(this.app,async()=>{
      try{
        const adapter=this.app.vault.adapter;
        if(!(adapter instanceof FileSystemAdapter)||!this.manifest.dir)throw Error('NATIVE_VIDEO_HELPER_NOT_INSTALLED');
        const root=fs.realpathSync(adapter.getBasePath()),pluginRoot=path.resolve(root,this.manifest.dir);
        if(!pluginRoot.startsWith(root+path.sep)||fs.realpathSync(pluginRoot)!==pluginRoot)throw Error('NATIVE_VIDEO_HELPER_UNSAFE');
        const selection=await selectApprovedWindow(selected,pluginRoot);
        await this.start();
        await this.nativeView.start(null,'window',selected,selection);
      }catch(error){
        const message=String(error?.message||'');
        new Notice('Hardware video unavailable: '+(/^NATIVE_VIDEO_[A-Z_]+$/.test(message)?message:'native helper / screen-recording permission')+'. Use existing share mode if needed.');
      }
    },'hardware').open();
  }
  async pair(){
    try{await this.start();new PairModal(this.app,this.bridge.newPairCode()).open();}
    catch{new Notice('Set your website origin first, and stop the bridge in other open vaults.');}
  }
  async stop(){this.nativeView?.stop();const bridge=this.bridge;this.bridge=null;if(bridge)await bridge.close();}
  async revoke(){if(this.bridge)await this.bridge.revoke();else{this.state.pairing=null;await this.persist();}await this.stop();}
  onunload(){void this.stop();}
};
