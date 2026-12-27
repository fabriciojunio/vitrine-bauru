import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { App } from '@/App';
import { fetchDeMentira, renderizar, resposta } from '@/testes/ajudantes';
import { avisarContato, chamar, ErroDaApi } from './api';
import dados from './dados-de-exemplo.json';
import { modoExemplo, responderComExemplo } from './exemplo';
import type { LojaCompleta, LojaNaVitrine, Pagina, ProdutoNaVitrine, ResumoDaVitrine } from './tipos';

const buscar = <T,>(caminho: string) => responderComExemplo(caminho) as Promise<T>;

afterEach(() => {
  act(() => modoExemplo.definir(false));
  vi.unstubAllEnvs();
});

describe('consultas respondidas com os dados de exemplo', () => {
  it('resume as lojas, os produtos e os filtros em ordem', async () => {
    const resumo = await buscar<ResumoDaVitrine>('/api/busca/resumo');

    expect(resumo.lojas).toBe(12);
    expect(resumo.produtos).toBe(36);
    expect(resumo.bairros[0]).toBe('Centro');
    expect(new Set(resumo.categorias).size).toBe(resumo.categorias.length);
  });

  it('procura sem ligar para acento nem maiúscula', async () => {
    const pagina = await buscar<Pagina<ProdutoNaVitrine>>('/api/busca/produtos?termo=CROCHE');

    expect(pagina.conteudo.map((produto) => produto.nome)).toEqual(['Manta de crochê de casal']);
  });

  it('combina bairro e categoria', async () => {
    const consulta = new URLSearchParams({ bairro: 'Vila Cardia', categoria: 'Alimentação' });
    const pagina = await buscar<Pagina<ProdutoNaVitrine>>(`/api/busca/produtos?${consulta}`);

    expect(pagina.total).toBe(4);
    expect(pagina.conteudo.every((produto) => produto.lojaNome === 'Doces da Lourdes')).toBe(true);
  });

  it('divide em páginas do mesmo jeito que o servidor', async () => {
    const primeira = await buscar<Pagina<ProdutoNaVitrine>>('/api/busca/produtos?tamanho=24');
    const segunda = await buscar<Pagina<ProdutoNaVitrine>>('/api/busca/produtos?pagina=1&tamanho=24');

    expect(primeira).toMatchObject({ total: 36, totalDePaginas: 2, temProxima: true });
    expect(segunda.conteudo).toHaveLength(12);
    expect(segunda.temProxima).toBe(false);
  });

  it('lista as lojas em ordem de nome', async () => {
    const pagina = await buscar<Pagina<LojaNaVitrine>>('/api/busca/lojas?tamanho=24');

    expect(pagina.conteudo[0]?.nomeDoNegocio).toBe('Ateliê Fio de Prosa');
    expect(pagina.total).toBe(12);
  });

  it('abre a loja pelo apelido, só com os produtos dela', async () => {
    const completa = await buscar<LojaCompleta>('/api/busca/lojas/bicicletaria-do-ze');

    expect(completa.loja.nomeDoNegocio).toBe('Bicicletaria do Zé');
    expect(completa.produtos).toHaveLength(3);
  });

  it('não inventa resposta para loja ou endereço que não existe', async () => {
    await expect(buscar('/api/busca/lojas/nao-existe')).resolves.toBeNull();
    await expect(buscar('/api/busca/outra-coisa')).resolves.toBeNull();
  });

  it('usa as mesmas lojas e produtos que o back-end semeia', () => {
    const java = readFileSync(
      '../contratos/src/main/java/br/com/vitrinebauru/contratos/demonstracao/DadosDaDemonstracao.java',
      'utf8',
    );

    for (const loja of dados.lojas) {
      expect(java).toContain(`"${loja.apelidoNaUrl}"`);
    }
    for (const produto of dados.produtos) {
      expect(java).toContain(`"${produto.nome}"`);
    }
    expect(java.match(/new Loja\(loja/g)).toHaveLength(dados.lojas.length);
    expect(java.match(/, true\)/g)).toHaveLength(dados.produtos.length);
  });
});

describe('quando recorrer ao exemplo', () => {
  it('com a opção desligada, a falha do servidor continua sendo falha', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('sem rede')));

    await expect(chamar('/api/busca/resumo')).rejects.toBeInstanceOf(ErroDaApi);
    expect(modoExemplo.emUso()).toBe(false);
  });

  describe('na demonstração publicada', () => {
    beforeEach(() => vi.stubEnv('VITE_DADOS_DE_EXEMPLO', 'true'));

    it('usa a resposta do servidor quando ele responde', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta({ lojas: 1 })));

      await expect(chamar('/api/busca/resumo')).resolves.toEqual({ lojas: 1 });
      expect(modoExemplo.emUso()).toBe(false);
    });

    it.each([
      ['rede caída', () => Promise.reject(new TypeError('sem rede'))],
      ['erro do servidor', () => Promise.resolve(resposta({}, 503))],
    ])('recorre ao exemplo com %s e para de insistir', async (_caso, responder) => {
      const espiao = vi.fn().mockImplementation(responder);
      vi.stubGlobal('fetch', espiao);

      await expect(chamar('/api/busca/resumo')).resolves.toMatchObject({ lojas: 12 });
      await chamar('/api/busca/lojas');

      expect(espiao).toHaveBeenCalledTimes(1);
    });

    it('não esconde um erro que o servidor respondeu de propósito', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta({ detail: 'Muitas buscas.' }, 429)));

      await expect(chamar('/api/busca/produtos')).rejects.toThrow('Muitas buscas.');
      expect(modoExemplo.emUso()).toBe(false);
    });

    it('nunca responde por login nem por ação que grava', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('sem rede')));

      await expect(chamar('/api/cadastro/auth/eu')).rejects.toBeInstanceOf(ErroDaApi);
      await expect(chamar('/api/busca/contatos', { metodo: 'POST' })).rejects.toBeInstanceOf(
        ErroDaApi,
      );
    });

    it('não registra contato de loja que não existe', () => {
      const espiao = vi.fn();
      vi.stubGlobal('fetch', espiao);
      modoExemplo.definir(true);

      avisarContato({ empreendedorId: 'x', origem: 'PAGINA_DA_LOJA' });

      expect(espiao).not.toHaveBeenCalled();
    });

    it('a página avisa que é exemplo e não oferece telefone inventado', async () => {
      vi.stubGlobal('fetch', fetchDeMentira({ '/api': new TypeError('sem rede') }));
      vi.stubGlobal('scrollTo', vi.fn());

      renderizar(<App />, '/loja/doces-da-lourdes');

      expect(await screen.findByRole('heading', { name: 'Doces da Lourdes' })).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('lojas e produtos de exemplo');
      expect(document.querySelector('a[href*="wa.me"]')).toBeNull();
    });
  });
});
