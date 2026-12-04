import Swal from "sweetalert2";
import "sweetalert2/dist/sweetalert2.min.css";

function theme(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function notify(message: string, tone: "error" | "ok" = "error") {
  if (!message) return;
  return Swal.fire({
    text: message,
    icon: tone === "ok" ? "success" : "error",
    theme: theme(),
    confirmButtonText: "OK",
  });
}

export async function confirmAlert(title: string, text: string, confirm = "Delete") {
  const result = await Swal.fire({
    title,
    text,
    icon: "warning",
    theme: theme(),
    showCancelButton: true,
    confirmButtonText: confirm,
    cancelButtonText: "Cancel",
    focusCancel: true,
    reverseButtons: true,
  });
  return result.isConfirmed;
}
