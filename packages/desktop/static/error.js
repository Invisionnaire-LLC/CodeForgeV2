const params = new URLSearchParams(location.search);
const fatal = params.get("fatal") === "true";
document.getElementById("reason").textContent = params.get("reason") || "";
if (fatal) {
  document.getElementById("detail").textContent =
    "It stopped several times in a row, so CodeForge is not restarting it on its own. The logs say why.";
}
document
  .getElementById("restart")
  .addEventListener("click", () => window.codeforgeDesktop?.restartServer());
document
  .getElementById("logs")
  .addEventListener("click", () => window.codeforgeDesktop?.openLogs());
