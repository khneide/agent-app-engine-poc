function visibleDialog(page, name) {
  const options = { name, exact: true };
  return page.getByRole("dialog", options).or(page.getByRole("alertdialog", options)).filter({ visible: true });
}

export async function beginConfirmation(page, trigger, step, observationError) {
  const panel = visibleDialog(page, step.dialog);
  if (await panel.count()) throw observationError("no matching confirmation before activating the control", "dialog already visible");
  const dialog = Promise.withResolvers();
  let native;
  function onDialog(value) {
    native = value;
    dialog.resolve(value);
  }
  page.once("dialog", onDialog);
  const clicked = trigger.click();
  try {
    const pending = await Promise.race([dialog.promise, clicked.then(async () => {
      await panel.waitFor({ state: "visible" });
      return undefined;
    })]);
    if (pending && (pending.type() !== "confirm" || step.dialog)) {
      throw observationError("the specified confirmation dialog", pending.type());
    }
    const message = pending ? pending.message() : (await panel.innerText()).trim();
    if (step.message !== undefined && step.message !== message) throw observationError(step.message, message);
    return { native: pending, panel, message, clicked };
  } catch (error) {
    await native?.dismiss();
    throw error;
  } finally {
    page.off("dialog", onDialog);
  }
}

export async function respondConfirmation(page, confirmation, { response, name }, observationError) {
  const { native, panel, clicked } = confirmation;
  if (native) {
    if (name) throw observationError(`confirmation control ${name}`, "native browser confirmation");
    if (response === "accept") await native.accept();
    else await native.dismiss();
    await clicked;
    return;
  }

  if (name) {
    await panel.getByRole("button", { name, exact: true }).click();
  } else if (response === "dismiss") {
    const cancel = panel.getByRole("button", { name: /^(?:cancel|no|close)$/i }).filter({ visible: true });
    if (await cancel.count() === 1) await cancel.click();
    else await page.keyboard.press("Escape");
  } else {
    const accept = panel.getByRole("button", { name: /^(?:confirm(?: .+)?|yes|ok|delete(?: .+)?|remove(?: .+)?)$/i });
    await accept.click();
  }
  await panel.waitFor({ state: "hidden" });
}
