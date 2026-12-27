/**
 * A vitrine de exemplo, para quando o servidor da demonstração não responde.
 *
 * O site e a API ficam em hospedagens diferentes, e a gratuita dorme ou perde
 * o banco. Quem abre o endereço publicado nessa hora precisa conseguir ver o
 * produto, então as consultas públicas passam a ser respondidas aqui, com as
 * mesmas lojas fictícias que o back-end semeia no modo demonstração.
 *
 * Só funciona com `VITE_DADOS_DE_EXEMPLO=true`. Num ambiente com lojas de
 * verdade isso fica desligado: mostrar loja inventada ali seria enganar quem
 * está procurando.
 */

import { formatarPreco } from './formato';
import type {
  LojaCompleta,
  LojaNaVitrine,
  Pagina,
  ProdutoNaVitrine,
  ResumoDaVitrine,
} from './tipos';

const TAMANHO_PADRAO = 24;
const ORDEM = new Intl.Collator('pt-BR');

let emUso = false;
const ouvintes = new Set<() => void>();

export const modoExemplo = {
  permitido: (): boolean => import.meta.env.VITE_DADOS_DE_EXEMPLO === 'true',
  emUso: (): boolean => emUso,
  definir(valor: boolean): void {
    emUso = valor;
    ouvintes.forEach((avisar) => avisar());
  },
  assinar(avisar: () => void): () => void {
    ouvintes.add(avisar);
    return () => ouvintes.delete(avisar);
  },
};

/** Minúsculo e sem acento, a mesma regra que o serviço de busca aplica. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function paginar<T>(itens: T[], consulta: URLSearchParams): Pagina<T> {
  const pagina = Number(consulta.get('pagina') ?? 0);
  const tamanho = Number(consulta.get('tamanho') ?? TAMANHO_PADRAO);
  const inicio = pagina * tamanho;

  return {
    conteudo: itens.slice(inicio, inicio + tamanho),
    pagina,
    tamanho,
    total: itens.length,
    totalDePaginas: Math.ceil(itens.length / tamanho),
    temProxima: inicio + tamanho < itens.length,
  };
}

/**
 * Responde uma consulta pública com os dados de exemplo.
 *
 * Devolve `null` quando o endereço não faz parte da vitrine pública ou a loja
 * não existe, e quem chamou segue com o erro que já tinha.
 */
export async function responderComExemplo(caminho: string): Promise<unknown> {
  // Carregado só na hora: quem tem servidor no ar não baixa estes dados.
  const dados = (await import('./dados-de-exemplo.json')).default;

  const lojas: LojaNaVitrine[] = dados.lojas.map((loja) => ({
    ...loja,
    telefoneWhatsapp: '',
    fotoDeCapaUrl: null,
  }));

  const produtos: ProdutoNaVitrine[] = dados.produtos.map((produto) => {
    const loja = lojas.find((candidata) => candidata.id === produto.empreendedorId);
    return {
      ...produto,
      precoFormatado: formatarPreco(produto.precoEmCentavos),
      imagemUrl: null,
      lojaNome: loja?.nomeDoNegocio ?? null,
      lojaApelido: loja?.apelidoNaUrl ?? null,
      bairro: loja?.bairro ?? null,
    };
  });

  const [endereco, busca] = caminho.split('?');
  const consulta = new URLSearchParams(busca);

  const combina = (bairro: string | null, categoria: string, textos: (string | null)[]) =>
    (!consulta.get('bairro') || consulta.get('bairro') === bairro) &&
    (!consulta.get('categoria') || consulta.get('categoria') === categoria) &&
    normalizar(textos.join(' ')).includes(normalizar(consulta.get('termo') ?? ''));

  if (endereco === '/api/busca/resumo') {
    const semRepetir = (valores: string[]) => [...new Set(valores)].sort(ORDEM.compare);
    return {
      lojas: lojas.length,
      produtos: produtos.length,
      bairros: semRepetir(lojas.map((loja) => loja.bairro)),
      categorias: semRepetir(lojas.map((loja) => loja.categoria)),
    } satisfies ResumoDaVitrine;
  }

  if (endereco === '/api/busca/produtos') {
    const achados = produtos.filter((p) =>
      combina(p.bairro, p.categoria, [p.nome, p.descricao, p.categoria, p.lojaNome, p.bairro]),
    );
    return paginar(achados, consulta);
  }

  if (endereco === '/api/busca/lojas') {
    const achadas = lojas
      .filter((l) =>
        combina(l.bairro, l.categoria, [l.nomeDoNegocio, l.descricao, l.categoria, l.bairro]),
      )
      .sort((a, b) => ORDEM.compare(a.nomeDoNegocio, b.nomeDoNegocio));
    return paginar(achadas, consulta);
  }

  const apelido = endereco?.match(/^\/api\/busca\/lojas\/([^/]+)$/)?.[1];
  const loja = lojas.find((candidata) => candidata.apelidoNaUrl === apelido);
  if (loja) {
    return {
      loja,
      produtos: produtos.filter((produto) => produto.empreendedorId === loja.id),
    } satisfies LojaCompleta;
  }

  return null;
}
