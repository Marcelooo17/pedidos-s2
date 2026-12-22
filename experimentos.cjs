// Ejecutar desde la carpeta del proyecto con Node 22 o superior.
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { setTimeout: pausa } = require('node:timers/promises');
process.chdir(__dirname);
const dir = 'evidencias/' + Date.now();
fs.mkdirSync(dir, {recursive: true});
const salida = dir + '/registro.txt';
const procesos = new Set();
const datos = {equipo: require('os').cpus()[0].model, hilos: require('os').cpus().length, pruebas: []};
let paso, detenido = false, n = 193000;
const log = s => {
    console.log(s);
    fs.appendFileSync(salida, s + '\n');
    if (paso) paso.lineas.push(s);
};
function iniciarPaso(nombre) {
    paso = {nombre, lineas: [], peticiones: [], colas: []};
    datos.pruebas.push(paso);
    log('---- ' + nombre + ' ----');
}
const guardar = () => fs.writeFileSync(dir+'/datos.json', JSON.stringify(datos,null,2));
async function esperar(fn, tiempo=60000) {
    const fin = Date.now()+tiempo;
    while (Date.now()<fin) {
        if (await fn()) return;
        await pausa(100);
    }
    throw Error('Tiempo agotado en ' + paso?.nombre);
}
function ejecutar(servicio) {
    const hijo = spawn(process.execPath,[servicio+'/dist/index.js'],{
        env:{...process.env, RABBITMQ_URL:'amqp://127.0.0.1', INVENTARIO_GRPC:'127.0.0.1:50051', PORT:servicio==='inventario'?'3001':'3000',GRPC_PORT:'50051'},
        stdio:['ignore','pipe','pipe']
    });
    procesos.add(hijo);
    hijo.lineas=[];
    hijo.once('exit',()=>procesos.delete(hijo));
    for(const stream of [hijo.stdout,hijo.stderr]){
        require('readline').createInterface({input:stream}).on('line',linea=>{
            log('['+servicio+'] '+linea);
            hijo.lineas.push(linea);
        });
    }
    return hijo;
}
async function parar(hijo) {
    if(!procesos.has(hijo)) return;
    hijo.kill('SIGINT');
    await esperar(()=>!procesos.has(hijo),5000);
}
async function pedidos(){
    const p=ejecutar('pedidos');
    await esperar(()=>p.lineas.some(l=>l.includes('RabbitMQ conectado'))&&p.lineas.some(l=>l.includes('Pedidos escucha')),15000);
    return p;
}
async function pedir(ruta,metodo='POST',codigo=202,cuerpo){
    const t=performance.now();
    const respuesta=await fetch('http://127.0.0.1:3000'+ruta,{
        method:metodo,headers:{'Content-Type':'application/json'}, body:JSON.stringify(cuerpo),signal:AbortSignal.timeout(25000)
    });
    const json=await respuesta.json();
    const ms=Math.round(performance.now()-t);
    log(metodo+' '+ruta+'  HTTP '+respuesta.status+'  '+ms+' ms\n'+JSON.stringify(json));
    paso.peticiones.push({ruta,metodo,codigo:respuesta.status,ms,json});
    assert.equal(respuesta.status,codigo);
    return json;
}
const reporte=()=>pedir('/reportes?n='+n);
const admin = async ruta=>{
    const r=await fetch('http://127.0.0.1:15672/api/'+ruta,{headers:{authorization:'Basic '+Buffer.from('guest:guest').toString('base64')},signal:AbortSignal.timeout(2000)});
    if (!r.ok) throw Error('RabbitMQ HTTP '+r.status);
    return r.json();
};
async function broker(){
    await esperar(async()=>{try{return !!(await admin('overview')).rabbitmq_version}catch{return false}},90000);
}
async function cola(cantidad){
    let q;
    await esperar(async()=>{
        q=await admin('queues/%2F/reportes.solicitudes');
        return q.messages_ready===cantidad&&q.messages_unacknowledged===0&&q.consumers===0;
    },30000);
    paso.colas.push(q);
    log(q.name+'   Ready '+q.messages_ready+'   Unacked '+q.messages_unacknowledged+'   Total '+q.messages+'   Consumers '+q.consumers+'   durable '+q.durable);
    guardar();
}
const compose=accion=>execFileSync('docker',['compose','-p','grpc-pedidos',accion,'rabbitmq'],{stdio:'inherit'});
const escucha=p=>esperar(()=>p.lineas.some(l=>l.includes('escucha reportes.')),12000);
const listo=(ps,solicitudes)=>esperar(()=>solicitudes.every(s=>ps.some(p=>p.lineas.some(l=>l.includes('listo id: '+s.id)))),120000);
async function lote(cantidad){
    const solicitudes=[];
    for(let i=0;i<cantidad;i++) solicitudes.push(await reporte());
    return solicitudes;
}
async function pruebas(){
    iniciarPaso('Inicio');
    const contenedor=execFileSync('docker',['compose','-p','grpc-pedidos','ps','-aq','rabbitmq'],{encoding:'utf8'}).trim();
    if(!contenedor) execFileSync('docker',['compose','-p','grpc-pedidos','up','-d','rabbitmq'],{stdio:'inherit'});
    else compose('start');
    await broker();
    const previas=await admin('queues/%2F');
    const previa=previas.find(q=>q.name==='reportes.solicitudes');
    if(previa && (previa.messages!==0||previa.consumers!==0)) throw Error('Cola ocupada. Se conservan los mensajes anteriores.');
    const inv=ejecutar('inventario');
    await esperar(()=>inv.lineas.some(l=>l.includes('gRPC de inventario')),15000);
    let p=await pedidos();
    iniciarPaso('1. Tiempo del cliente');
    for(let i=0;i<5;i++){
        await pedir('/reporte/worker?n='+n,'GET',200);
        const ms=paso.peticiones.at(-1).ms;
        if(ms>=2000&&ms<=4000) break;
        if(i===4) throw Error('Revisar carga del equipo y repetir la calibración');
        n=Math.round(n*Math.sqrt(3000/ms)/1000)*1000;
    }
    datos.n=n;
    const r=ejecutar('reportes');
    await escucha(r);
    const primera=await reporte();
    await listo([r],[primera]);
    await parar(r);
    await cola(0);
    iniciarPaso('2. Interrupción y reentrega');
    const tres=await lote(3);
    await cola(3);
    const interrumpido=ejecutar('reportes');
    await esperar(()=>interrumpido.lineas.some(l=>l.includes('calcula id:')));
    await pausa(400);
    await parar(interrumpido);
    log('Consumidor interrumpido durante el cálculo. PID '+interrumpido.pid);
    await pausa(5500);
    await cola(3);
    const uno=ejecutar('reportes');
    await listo([uno],tres);
    assert(uno.lineas.some(l=>l.includes('reentregado: true')));
    guardar();
    iniciarPaso('3A. Un consumidor');
    await listo([uno],await lote(4));
    guardar();
    iniciarPaso('3B. Dos consumidores');
    const dos=ejecutar('reportes');
    await escucha(dos);
    await listo([uno,dos],await lote(4));
    await parar(uno); await parar(dos);
    await cola(0);
    iniciarPaso('4. Sin broker');
    const pendientes=await lote(2);
    await cola(2);
    detenido=true;
    compose('stop');
    await esperar(()=>p.lineas.some(l=>l.includes('conexión cerrada')),10000);
    assert.equal((await pedir('/reportes?n='+n,'POST',503)).error,'MENSAJERIA_NO_DISPONIBLE');
    await pedir('/pedidos','POST',201,{sku:'MOUSE-USB',cantidad:1});
    await pausa(500);
    guardar();
    iniciarPaso('5. Reinicio de RabbitMQ');
    compose('start'); detenido=false;
    await broker();
    await cola(2);
    await parar(p); p=await pedidos();
    const final=ejecutar('reportes');
    await listo([final],pendientes);
    await parar(final);
    await cola(0);
    datos.completo=true;
    guardar();
    log('Pruebas terminadas. Resultados en '+dir);
}
pruebas().catch(e=>{log(String(e.stack)); process.exitCode=1}).finally(()=>{
    guardar();
    for(const p of procesos) p.kill();
    if(detenido) compose('start');
});
