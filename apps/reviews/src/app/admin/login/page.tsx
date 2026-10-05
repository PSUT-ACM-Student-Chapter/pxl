import { LoginForm } from "./LoginForm";
import { Pxl } from "@/components/Pxl";

export default function LoginPage() {
  return (
    <div className="flex flex-col items-center gap-6">
      <Pxl mood="think" size={110} />
      <LoginForm />
    </div>
  );
}
