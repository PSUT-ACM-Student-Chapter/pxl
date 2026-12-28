import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <section className="panel p-8">
        <p className="kicker text-acm-dark">404</p>
        <h1 className="mt-2 text-xl font-bold text-title">Page not found</h1>
        <p className="mt-2 text-sm text-ink/75">
          That analytics view or dashboard does not exist or may have been removed.
        </p>
        <div className="mt-6">
          <Link href="/" className="btn">
            Back to Overview
          </Link>
        </div>
      </section>
    </div>
  );
}
