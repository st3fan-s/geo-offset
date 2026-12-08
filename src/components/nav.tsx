"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./icon";

export function NavLinks({ items }: { items: ({ grp: string } | { href: string; label: string; icon: IconName; ct?: number; soon?: string })[] }) {
  const path = usePathname();
  const hrefs = items.filter((i): i is { href: string } & typeof i => "href" in i).map((i) => i.href);
  const active = hrefs.filter((h) => path === h || path.startsWith(h + "/")).sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="nav">
      {items.map((it, i) => "grp" in it ? <div className="grp" key={i}>{it.grp}</div> : (
        <Link key={it.href} href={it.href} aria-current={it.href === active ? "page" : undefined}>
          <Icon n={it.icon} />{it.label}
          {it.ct ? <span className="ct">{it.ct}</span> : it.soon ? <span className="soon">{it.soon}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
