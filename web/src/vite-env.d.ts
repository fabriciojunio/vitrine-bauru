/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Endereço do back-end. Vazio em desenvolvimento, quando o próprio Vite faz
   * o repasse; preenchido no build da Vercel, onde o front e a API ficam em
   * domínios diferentes.
   */
  readonly VITE_API_URL?: string;
  /**
   * `true` só na demonstração publicada: quando o servidor não responde, a
   * vitrine pública mostra as lojas fictícias embutidas no site.
   */
  readonly VITE_DADOS_DE_EXEMPLO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
