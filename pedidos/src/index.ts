import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto";
import {contarPrimos} from "./calculo";
import {Worker} from "node:worker_threads";
import path from "node:path"
import { aHttp, llamarConReintentos } from "./inventario-grpc";

const PORT= Number(process.env.PORT?? 3000);
const INVENTARIO_GRPC = process.env.INVENTARIO_GRPC ?? "localhost:50051";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 2000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)

interface Pedido {
    id: string;
    clave: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidos = new Map<string, Pedido>();
const enCurso = new Set<string>();
const app= express();
app.use(express.json());

app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json([...pedidos.values()]);

});

app.post("/pedidos", async (req: Request, res: Response) => {
  const { sku, cantidad } = req.body ?? {};
  const clave = req.get("Idempotency-Key")?.trim() || randomUUID();
  if (enCurso.has(clave)) {
    console.log("[pedidos] 409 en proceso", clave);
    res.status(409).json({ error: "PEDIDO_EN_PROCESO" });
    return;
  }

  const anterior = pedidos.get(clave);
  if (anterior) {
    if (anterior.sku !== sku || anterior.cantidad !== cantidad) {
      console.log("[pedidos] 422 datos distintos", clave);
      res.status(422).json({ error: "CLAVE_CON_OTROS_DATOS" });
      return;
    }
    console.log("[pedidos] 201 pedido repetido", clave, anterior.id);
    res.set("Idempotent-Replayed", "true").status(201).json(anterior);
    return;
  }

  if (typeof sku !== "string" || !sku.trim() || !Number.isInteger(cantidad) ||
      cantidad <= 0 || cantidad > 2147483647) {
    res.status(400).json({ error: "Se requiere un SKU y una cantidad entera positiva válida." });
    return;
  }
  const inicio = performance.now();
  enCurso.add(clave);
  try {
    console.log("[pedidos] Reservar", clave, sku, cantidad);
    await llamarConReintentos("Reservar", { sku, cantidad, clave });
    const pedido: Pedido = { id: randomUUID(), clave, sku, cantidad, creadoEn: new Date().toISOString() };
    pedidos.set(clave, pedido);
    console.log("[pedidos] 201 pedido creado", clave, pedido.id);
    res.status(201).json(pedido);
  } catch (error) {
    const duracionMs = Math.round(performance.now() - inicio);
    const { status, cuerpo } = aHttp(error);
    console.error("[pedidos]", status, clave, cuerpo.error, cuerpo.motivo);
    res.status(status).json({ ...cuerpo, duracionMs });
  } finally {
    enCurso.delete(clave);
  }
});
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

app.listen(PORT,()=>{

console.log("servicio de pedidos escuchando en el puerto: "+PORT+ " inventario: "+INVENTARIO_GRPC+ " timeout: "+TIMEOUT_MS+"ms");

});

