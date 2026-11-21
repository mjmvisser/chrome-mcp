// The block page of TSD-04 section 5.2. It shows the host from the query with `textContent`.
const host = new URL(location.href).searchParams.get("host") ?? "";
const target = document.getElementById("host");
if (target) target.textContent = host === "" ? "(unknown host)" : host;
