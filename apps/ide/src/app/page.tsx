import { Pxl } from "@/components/Pxl";
import { Compiler } from "./Compiler";

/** The whole site: one online compiler. */
export default function Home() {
  return <Compiler logo={<Pxl size={22} animate={false} />} />;
}
