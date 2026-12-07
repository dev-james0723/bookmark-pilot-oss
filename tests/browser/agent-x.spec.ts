import {test,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
test.beforeEach(async({page})=>{await page.goto('/library');await expect(page.getByRole('heading',{name:'Bookmark Library · Local QA'})).toBeVisible();});
test('missing sign-in gives cached results, preserves the question through reconnect and never queues a paid turn',async({page})=>{
  let turns=0;page.on('request',req=>{if(req.url().endsWith('/api/agent-x/turns'))turns++;});
  await page.route('**/api/agent-x/connection',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'not-connected'})}));
  await page.getByRole('button',{name:'Ask X',exact:true}).click();const panel=page.getByRole('dialog',{name:'Ask X'});
  const reconnect=panel.getByRole('link',{name:'連接 X 帳戶'});await expect(reconnect).toBeVisible();
  await panel.getByLabel('向 Agent X 提問').fill('agent memory');await panel.getByRole('button',{name:'Ask X ↗',exact:true}).click();
  await expect(panel.getByLabel('Retrieved evidence')).toContainText('Agent memory layers');
  await expect(panel.getByText('未進行雲端推理。',{exact:false})).toBeVisible();expect(turns).toBe(0);
  await expect(panel.getByLabel('向 Agent X 提問')).toHaveValue('agent memory');await expect(panel.getByRole('alert')).not.toHaveText('not-connected');
  const recoveryAxe=await new AxeBuilder({page}).include('.ax-drawer').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(recoveryAxe.violations).toEqual([]);
  await panel.getByLabel('向 Agent X 提問').fill('About web design');
  await page.route('**/api/x/connect?*',async route=>{await page.unroute('**/api/agent-x/connection');await route.continue();});
  await reconnect.click();await expect(page.getByRole('dialog',{name:'Ask X'})).toBeVisible();
  await expect(page.getByLabel('向 Agent X 提問')).toHaveValue('About web design');expect(turns).toBe(0);
  await page.getByLabel('向 Agent X 提問').fill('agent memory');await page.getByRole('button',{name:'Ask X ↗',exact:true}).click();
  await expect(page.getByText('根據已檢索的來源',{exact:false})).toBeVisible();expect(turns).toBe(1);
});
test('persistent Ask X, page/@ context, skill picker, cited answer and native action verification',async({page})=>{
  const turns:Array<{threadId?:string}>=[];page.on('request',request=>{if(request.url().endsWith('/api/agent-x/turns'))turns.push(request.postDataJSON());});
  await page.getByRole('button',{name:'影片 · Ask X'}).click();
  const panel=page.getByRole('dialog',{name:'Ask X'});await expect(panel).toBeVisible();
  await expect(panel.getByLabel('已附加 context')).toContainText('Memory video');
  await panel.getByRole('button',{name:'移除 context Memory video'}).click();await expect(panel.getByLabel('已附加 context')).not.toContainText('Memory video');
  await panel.getByRole('button',{name:'選擇 @ context'}).click();await panel.getByRole('button',{name:'Agent memory layers',exact:true}).click();
  await expect(panel.getByLabel('已附加 context')).toContainText('Agent memory layers');
  await panel.getByRole('button',{name:'選擇 / skill'}).click();await panel.getByRole('button',{name:'/recall',exact:true}).click();
  await panel.getByLabel('向 Agent X 提問').fill('Recall agent memory');await panel.getByRole('button',{name:'Ask X ↗',exact:true}).click();
  await expect(panel.getByLabel('Retrieved evidence')).toBeVisible();await expect(panel.getByLabel('Retrieved evidence')).toContainText('Agent memory');
  await expect(panel.getByText('根據已檢索的來源',{exact:false})).toBeVisible();
  const selectedThread=await panel.getByLabel('Agent X 對話').inputValue();expect(selectedThread).not.toBe('');
  await expect(panel.getByLabel('Agent X 對話').locator('option:checked')).toHaveText('Recall agent memory');
  await panel.getByRole('button',{name:'建議：action.create →'}).click();await expect(panel.getByText('確認儲存至 Bookmark Pilot')).toBeVisible();await panel.getByRole('button',{name:'確認儲存',exact:true}).click();
  await expect(panel.getByText('已透過 Bookmark Pilot 儲存，並重讀驗證完成。')).toBeVisible();
  expect(turns[1].threadId).toBe(selectedThread);
  await panel.getByRole('button',{name:'關閉 Ask X'}).click();await expect(panel).toBeHidden();
});
test('Watch It timestamps and project page scope',async({page})=>{
  await page.getByRole('button',{name:'影片 · Ask X'}).click();const panel=page.getByRole('dialog',{name:'Ask X'});
  await panel.getByLabel('向 Agent X 提問').fill('Where does he explain the memory problem?');await panel.getByRole('button',{name:'Ask X ↗',exact:true}).click();
  await expect(panel.getByLabel('Retrieved evidence')).toContainText('2:15');await expect(panel.getByRole('link',{name:'查看證據 @ 2:15 ↗'})).toHaveAttribute('href',/t=135/);
  await panel.getByRole('button',{name:'關閉 Ask X'}).click();await page.getByRole('button',{name:'Rafii · Ask X'}).click();await expect(panel.getByLabel('已附加 context')).toContainText('@project · Rafii');
});
test('offline local recall and no paid work is queued on reconnect',async({page,context})=>{
  await page.getByRole('button',{name:'Ask X',exact:true}).click();const panel=page.getByRole('dialog',{name:'Ask X'});await expect(panel).toBeVisible();
  await context.setOffline(true);await expect(panel.getByText('Local recall · 離線')).toBeVisible();
  await panel.getByLabel('向 Agent X 提問').fill('agent memory');await panel.getByRole('button',{name:'Ask X ↗',exact:true}).click();
  await expect(panel.getByText('未進行雲端推理。',{exact:false})).toBeVisible();await expect(panel.getByLabel('Retrieved evidence')).toContainText('Agent memory layers');
  let queued=0;page.on('request',r=>{if(r.url().endsWith('/api/agent-x/turns'))queued++;});await context.setOffline(false);await expect(panel.getByText('Online',{exact:true})).toBeVisible();await page.waitForTimeout(900);expect(queued).toBe(0);
});
test('layout, keyboard focus, accessibility and reduced motion',async({page},testInfo)=>{
  await page.emulateMedia({reducedMotion:'reduce'});await page.getByRole('button',{name:'Ask X',exact:true}).click();const panel=page.getByRole('dialog',{name:'Ask X'});
  await expect(panel).toBeVisible();const box=await panel.boundingBox();const viewport=page.viewportSize()!;expect(box.x).toBeGreaterThanOrEqual(-1);expect(box.width).toBeLessThanOrEqual(viewport.width+1);expect(box.height).toBeLessThanOrEqual(viewport.height+1);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);expect(await panel.evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
  for(let i=0;i<10;i++){await page.keyboard.press('Tab');expect(await panel.evaluate(el=>el.contains(document.activeElement))).toBe(true);}
  const axe=await new AxeBuilder({page}).include('.ax-drawer').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(axe.violations).toEqual([]);
  await page.screenshot({path:'test-results/agent-x-'+testInfo.project.name+'.png',fullPage:true});await page.keyboard.press('Escape');await expect(panel).toBeHidden();await expect(page.getByRole('button',{name:'Ask X',exact:true})).toBeFocused();
});
