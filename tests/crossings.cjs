const {chromium}=require('playwright');
const assert=require("node:assert/strict");
const url=process.env.URL||"http://127.0.0.1:4183/";
(async()=>{
  const browser=await chromium.launch({channel:process.env.CHANNEL||'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:840}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url+'?view=zeppelin&lang=en',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>state.data&&BRIDGES.O&&STREETS.polys.size&&SURVEY.stats.loaded>3);
    for(const k of ['zeppelin','nord','leutzsch','mdr','portal','region']){
      if(k!=='zeppelin'){
        await page.locator('#tabs3 button').nth(2).click();
        await page.locator('.places3 button').nth(['nord','leutzsch','mdr','zeppelin','portal','region'].indexOf(k)).click();
      }
      await page.waitForFunction(()=>!map.isMoving());
      const delta=await page.evaluate(k=>distM(map.getCenter().toArray(),CAMERAS[k].center),k);
      assert(delta<1,k+" displaced by "+delta+"m");
      if(k==="portal"){
        assert(await page.evaluate(()=>BRIDGES.items.some(it=>it.b===10&&it.t&&distM(it.p[0],map.getCenter().toArray())<80)));
      }
      assert.equal(new URL(page.url()).searchParams.get('view'),k);
      await page.waitForTimeout(3000);
      if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/'+k+'-v3.jpg',quality:92,timeout:45000});
      console.log(k,await page.evaluate(()=>[map.getZoom(),SURVEY.stats]));
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
