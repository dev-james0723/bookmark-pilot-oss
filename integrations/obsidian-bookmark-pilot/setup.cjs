/* eslint-disable @typescript-eslint/no-require-imports */
const fs=require('node:fs');
const path=require('node:path');
const {discover,installed,normalizedOrigin}=require('./discovery.cjs');
const files=['manifest.json','main.js'];
function setup(args){
  const vaults=discover();
  if(args[0]==='list'||!args.length){
    return {appDetected:installed(undefined,undefined,undefined,vaults),vaults:vaults.map(({id,name,root,open})=>({id,name,path:root,open})),download:'https://obsidian.md/download'};
  }
  if(args[0]!=='install')throw Error('Usage: node setup.cjs list OR node setup.cjs install --vault <registered-id> --origin <website-origin>');
  function arg(name){const i=args.indexOf(name);return i>=0?args[i+1]:undefined;}
  const selected=vaults.find(v=>v.id===arg('--vault'));
  if(!selected)throw Error('SELECT_A_REGISTERED_VAULT');
  const origin=normalizedOrigin(arg('--origin'));
  const configName=arg('--config-dir')||'.obsidian';
  if(!/^\.[a-zA-Z0-9_.-]+$/.test(configName)||configName==='..')throw Error('INVALID_CONFIG_DIRECTORY');
  const config=path.join(selected.root,configName),plugins=path.join(config,'plugins'),destination=path.join(plugins,'bookmark-pilot-bridge');
  if(!fs.existsSync(config)||!fs.statSync(config).isDirectory()||fs.realpathSync(config)!==config)throw Error('OPEN_VAULT_IN_OBSIDIAN_FIRST_OR_SELECT_CONFIG_DIRECTORY');
  if(!fs.existsSync(plugins))fs.mkdirSync(plugins,{mode:0o700});
  if(fs.realpathSync(plugins)!==plugins)throw Error('PLUGIN_FOLDER_SYMLINK');
  if(!fs.existsSync(destination))fs.mkdirSync(destination,{mode:0o700});
  if(fs.realpathSync(destination)!==destination)throw Error('PLUGIN_FOLDER_SYMLINK');
  for(const name of files){
    const dest=path.join(destination,name),bytes=fs.readFileSync(path.join(__dirname,name));
    if(fs.existsSync(dest)){
      if(fs.lstatSync(dest).isSymbolicLink()||!fs.readFileSync(dest).equals(bytes))throw Error('EXISTING_PLUGIN_VERSION_REQUIRES_EXPLICIT_UPDATE');
    }
  }
  for(const name of files){const dest=path.join(destination,name);if(!fs.existsSync(dest))fs.copyFileSync(path.join(__dirname,name),dest,fs.constants.COPYFILE_EXCL);}
  const settings=path.join(destination,'data.json');
  if(!fs.existsSync(settings))fs.writeFileSync(settings,JSON.stringify({origin,syncAllowed:false,autoStart:false},null,2),{flag:'wx',mode:0o600});
  else if(fs.lstatSync(settings).isSymbolicLink())throw Error('SETTINGS_SYMLINK');
  return {installed:true,vault:selected.name,plugin:'Bookmark Pilot Bridge',next:'Open the selected vault in Obsidian, enable Bookmark Pilot Bridge under Community plugins, enable two-way sync if desired, then Start bridge and pair. No existing notes or plugin enablement settings changed.'};
}
if(require.main===module){try{console.log(JSON.stringify(setup(process.argv.slice(2)),null,2));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={setup};
