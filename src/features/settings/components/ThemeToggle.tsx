import { useKanbanStore } from '../../../store/useKanbanStore';
import { Sun, Moon } from 'lucide-react'; // Assuming you use lucide-react for icons

export function ThemeToggle() {
  const darkMode = useKanbanStore((state) => state.darkMode);
  const toggleDarkMode = useKanbanStore((state) => state.toggleDarkMode);

  return (
    <button
      onClick={toggleDarkMode}
      className="p-2 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
      aria-label="Toggle Dark Mode"
    >
      {darkMode ? (
        <Sun className="w-5 h-5 text-amber-400" />
      ) : (
        <Moon className="w-5 h-5 text-slate-700" />
      )}
    </button>
  );
}