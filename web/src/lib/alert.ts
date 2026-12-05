import Swal from "sweetalert2";
import "sweetalert2/dist/sweetalert2.min.css";

function theme(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function popup(confirmClass: string) {
  return {
    theme: theme(),
    heightAuto: false,
    customClass: {
      popup: "neo-alert",
      confirmButton: confirmClass,
      cancelButton: "neo-cancel",
    },
  } as const;
}

export function notify(message: string, tone: "error" | "ok" = "error") {
  if (!message) return;
  return Swal.fire({
    text: message,
    icon: tone === "ok" ? "success" : "error",
    confirmButtonText: "OK",
    ...popup("neo-ok"),
  });
}

export async function confirmAlert(title: string, text: string, confirm = "Delete") {
  const result = await Swal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: confirm,
    cancelButtonText: "Cancel",
    focusCancel: true,
    reverseButtons: true,
    ...popup(confirm.toLowerCase() === "delete" ? "neo-danger" : "neo-ok"),
  });
  return result.isConfirmed;
}
