const columns = "collection,id,data,created_at,updated_at,deleted_at,version";

export async function pullRecords(client, owner, assertActive, pageSize = 250) {
  const rows = [];
  let expected;
  do {
    assertActive();
    const { data, count, error } = await client
      .from("kaizen_records")
      .select(columns, { count: "exact" })
      .eq("user_id", owner)
      .order("collection")
      .order("id")
      .range(rows.length, rows.length + pageSize - 1);
    assertActive();
    if (error) throw error;
    expected ??= count;
    if (
      !Number.isInteger(count) ||
      count !== expected ||
      !Array.isArray(data) ||
      (!data.length && rows.length < count)
    )
      throw new Error("Pull incompleto");
    rows.push(...data);
  } while (rows.length < expected);
  if (
    new Set(rows.map((r) => JSON.stringify([r.collection, r.id]))).size !==
      expected ||
    rows.length !== expected
  )
    throw new Error("Pull instabile");
  return rows;
}

export async function writeRecord(client, row, expectedVersion) {
  if (
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0 ||
    !Number.isSafeInteger(row.version) ||
    row.version <= expectedVersion
  ) {
    throw new Error("Versione attesa o proposta non valida");
  }
  const table = client.from("kaizen_records");
  const query =
    expectedVersion === 0
      ? table.insert(row)
      : table
          .update({
            data: row.data,
            deleted_at: row.deleted_at,
            version: row.version,
          })
          .eq("user_id", row.user_id)
          .eq("collection", row.collection)
          .eq("id", row.id)
          .eq("version", expectedVersion);
  const { data, error } = await query.select("id");
  if (error) throw error;
  if (data?.length !== 1) {
    const conflict = new Error("Versione cambiata: rileggere il record");
    conflict.code = "KAIZEN_VERSION_CONFLICT";
    throw conflict;
  }
}
