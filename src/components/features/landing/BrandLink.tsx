import Image from "next/image";
import Link from "next/link";

export function BrandLink() {
    return (
        <Link href="/" className="-m-1.5 inline-flex items-center gap-2 p-1.5">
            <Image src="/icon.svg" alt="" width={32} height={32} />
            <span className="text-lg font-semibold text-zinc-900 dark:text-white">MoneyTag</span>
        </Link>
    );
}
