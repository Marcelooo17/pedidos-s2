import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto"; // ES PARA GENERAR VALORES ALEATOREOS
import {contarPrimos} from "./calculo"; ///
import {Worker} from "node:worker_threads"; // importar el uso de lworker
import path from "node:path"
import { llamar, aHttp } from "./inventario-grpc";
import {conectar, publicar} from "./mensajeria"

const PORT= Number(process.env.PORT?? 3000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)


interface Pedido {
    id: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidos: Pedido []=[];
const app= express();
app.use(express.json());

// consulta salud del servicio
app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

/// listado de pedidos
app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json(pedidos);

});
// saervicio de ingreso de pedidos

app.post("/pedidos",async(req: Request, res: Response )=>{
const {sku, cantidad}= req.body??{};
if (typeof sku !== "string" || typeof cantidad !== "number" || cantidad <=0){
     res.status(400).json ({error: " tipos de datos incorrectos o cantidad negativa"});
     return;

}
const inicio = performance.now(); // tomar el tiempo de inicio

try{
        const stock = await llamar<{ sku: string; disponible: number }>("ConsultarStock", { sku });
        if(stock.disponible < cantidad){
            res.status(409).json ({error: "stock insuficiente "+ " disponible: "+stock.disponible});
            return;
        }
        const pedido: Pedido = {id : randomUUID(), sku, cantidad, creadoEn: new Date().toISOString()};
        pedidos.push(pedido);
        res.status(201).json(pedido);

        const publicado = await publicar("pedido.creado", {tipo:"PedidoCreado",...pedido})

        if(!publicado) console.error("pedido.creado no publicado " + pedido.id)

    } catch (error) {
            const duracionMs= Math.round( performance.now() - inicio);
            const { status, cuerpo } = aHttp(error);
            console.error("[pedidos] " + cuerpo.error + ": " + cuerpo.motivo);
            res.status(status).json({ ...cuerpo, duracionMs });
}
});


/////
    function leerN(req: Request):number{
        const n = Number(req.query.n ?? REPORTE_N);
        return Number.isInteger(n) && n>0 && n<=50_000_000 ? n : REPORTE_N;
    };

app.get("/reporte/bloqueante",(req: Request, res: Response )=>{
    const n= leerN(req);
    const inicio= performance.now();
    const primos= contarPrimos(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"bloqueando",n, primos, duracionMs});
});

/// con el hilo del worker
// importar libreria de path y worker
//import {Worker} from "node:worker_threads"; // importar el uso de lworker
//import path from "node:path"

function contarPrimosenWorker(n:number): Promise<number>{

    return new Promise (( resolve,reject)=>{
            const archivo = path.join (__dirname, "worker-reporte.js");
            const w= new Worker(archivo, {workerData:{n}});
        w.once("message",(primos: number) => resolve(primos) );
        w.once("error",reject);

        });

};

app.get("/reporte/worker", async (req: Request, res: Response )=>{
 const n= leerN(req);
    const inicio= performance.now();
    const primos= await contarPrimosenWorker(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"worker",n, primos, duracionMs});

});

app.post("/reportes", async (req: Request, res: Response) => {
    const solicitud = {
        tipo: "ReporteSolicitado",
        id: randomUUID(),
        n: leerN(req),
        solicitadoEn: new Date().toISOString()
    };
    if (!await publicar("reporte.solicitado", solicitud)) {
        console.error("reporte.solicitado no publicado " + solicitud.id);
        res.status(503).json({ error: "MENSAJERIA_NO_DISPONIBLE" });
        return;
    }
    res.status(202).json({ ...solicitud, estado: "en cola" });
});

conectar().catch(error => console.error("RabbitMQ no disponible:", error.message));
app.listen(PORT, () => console.log("Pedidos escucha en " + PORT));
