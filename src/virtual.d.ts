/** Nombres de los archivos de supabase/migrations (los genera vite.config.ts al compilar). */
declare module "virtual:migraciones" {
  const archivos: string[];
  export default archivos;
}
