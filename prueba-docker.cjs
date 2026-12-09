const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: esperar } = require("node:timers/promises");

const proyecto = "morales-" + randomUUID().slice(0, 8);
const env = { ...process.env, PUERTO_PEDIDOS: "0", PUERTO_INVENTARIO: "0", PUERTO_GRPC: "0" };
const registro = [];
function mostrar(texto) {
  console.log(texto);
  registro.push(texto);
}
function compose(...args) {
  mostrar("$ docker compose -p " + proyecto + " " + args.join(" "));
  return execFileSync("docker", ["compose", "-p", proyecto, ...args], {
    cwd: __dirname, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"]
  }).trim();
}
function direccion(servicio, puerto) {
  const enlace = compose("port", servicio, String(puerto)).split(/\r?\n/)[0];
  return "http://127.0.0.1:" + enlace.slice(enlace.lastIndexOf(":") + 1);
}
async function compra(base, clave, cantidad) {
  mostrar("POST /pedidos | Idempotency-Key: " + clave + " | MORALES-USB x " + cantidad);
  const r = await fetch(base + "/pedidos", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": clave },
    body: JSON.stringify({ sku: "MORALES-USB", cantidad }), signal: AbortSignal.timeout(20000)
  });
  mostrar("HTTP " + r.status + " " + (await r.text()));
  return r.status;
}
async function leer(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  mostrar("GET " + url + " -> " + JSON.stringify(cuerpo));
  return cuerpo;
}
async function ejecutar() {
  compose("up", "-d", "--build", "--wait");
  try {
    const pedidos = direccion("pedidos", 3000);
    const inventario = direccion("inventario", 3001);
    const inicial = await leer(inventario + "/stock/MORALES-USB");
    assert.equal(inicial.disponible, 25);
    assert.equal(await compra(pedidos, "morales-docker-001", 2), 201);
    compose("pause", "inventario");
    let pendiente;
    try {
      pendiente = compra(pedidos, "morales-docker-002", 3).catch(e => { mostrar(String(e)); return 0; });
      await esperar(5000);
    } finally {
      compose("unpause", "inventario");
    }
    if ((await pendiente) !== 201) assert.equal(await compra(pedidos, "morales-docker-002", 3), 201);
    const stock = await leer(inventario + "/stock/MORALES-USB");
    const lista = (await leer(pedidos + "/pedidos")).filter(p => p.sku === "MORALES-USB");
    const unidades = lista.reduce((total, p) => total + p.cantidad, 0);
    mostrar("Cuadre: inicial " + inicial.disponible + ", actual " + stock.disponible +
      ", unidades en pedidos " + unidades + ", fantasma " + (inicial.disponible - stock.disponible - unidades));
    assert.equal(stock.disponible, 20);
    assert.equal(unidades, 5);
    assert.equal(lista.length, 2);
  } finally {
    try { mostrar(compose("logs", "--no-color", "inventario")); }
    finally { compose("down"); }
  }
}
ejecutar().catch(e => { mostrar(e.message); process.exitCode = 1; }).finally(() => {
  const archivo = path.join(__dirname, "evidencia-docker.log");
  writeFileSync(archivo, registro.join("\n") + "\n", "utf8");
  console.log("Registro: " + archivo);
});
