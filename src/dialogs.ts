import dialogPolyfill from 'dialog-polyfill'

export function prepareDialog(dialog: HTMLDialogElement | null) {
  if (dialog && typeof dialog.showModal !== 'function') {
    dialog.classList.add('fixed')
    dialogPolyfill.registerDialog(dialog)
  }
}
