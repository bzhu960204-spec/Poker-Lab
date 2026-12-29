import { NavLink, Outlet } from 'react-router';
import { NAV_ITEMS } from '../nav';
import { DataBanners } from './DataBanners';

export function AppLayout() {
  return (
    <div className="flex h-full">
      <aside className="flex w-52 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 p-4">
        <div className="mb-6 flex items-center gap-2 px-2">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          <span className="text-lg font-bold tracking-tight">
            Nut<span className="text-emerald-400">sight</span>
          </span>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.path}
              to={`/${item.path}`}
              className={({ isActive }) =>
                `rounded-md px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <p className="mt-auto px-2 text-xs text-slate-500">Post-session study only</p>
      </aside>
      <main className="min-w-0 flex-1 overflow-auto p-8">
        <DataBanners />
        <Outlet />
      </main>
    </div>
  );
}
