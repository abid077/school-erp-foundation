import { it, expect, vi } from "vitest";
import { registerEmail, resendConfirmation } from "./confirmation";

it("uses the same public ERP address for new and reissued confirmation links", () => {
  const signUp = vi.fn(),
    resend = vi.fn();
  const email = "student@example.invalid";
  const options = {
    emailRedirectTo: "https://school-erp-foundation.vercel.app/",
  };
  registerEmail({ signUp }, { email, password: "test-only" });
  resendConfirmation({ resend }, email);
  expect(signUp).toHaveBeenCalledWith({
    email,
    password: "test-only",
    options,
  });
  expect(resend).toHaveBeenCalledWith({ email, type: "signup", options });
});
