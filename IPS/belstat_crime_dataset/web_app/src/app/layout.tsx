import './globals.css';

export const metadata = {
  title: 'Атлас преступности Беларуси',
  description: 'Годовая статистика зарегистрированных преступлений по районам Беларуси.',
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ru"><body>{children}</body></html>;
}
