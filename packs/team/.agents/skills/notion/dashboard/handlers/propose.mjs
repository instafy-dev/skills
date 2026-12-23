// The site may propose text. It never has access to the connector.
const kit = await import(process.env.BIND_KIT);
const { intent } = await kit.readInput();
const { note } = intent.params;
const ref = "brief:" + crypto.randomUUID();
kit.records([{
  type: "claim", cid: kit.rid("clm", ref, "note", "brief"), ref, attr: "note",
  value: note, status: "ok", basis: "user_note", confidence: "high",
  prov: { source: "brief", lane: "local", observed_at: new Date().toISOString(), ttl_s: 86400 }
}]);
kit.done("Sent for owner review");
