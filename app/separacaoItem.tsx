// app/separacaoItem.tsx

import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  TextInput,
  Alert,
  BackHandler,
  Modal,
} from 'react-native';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import {
  queryJson,
  iniciarSeparacaoWMS,
  rejeitarSeparacaoWMS,
  buscarCodEndPorEndereco,
  buscarItemTarefaWMS,
  moverEstoqueItemWMS,
  verificarTodosItensFinalizadosWMS,
  finalizarTarefaWMS,
  verificarEnderecoLivre,
  listarProximosItensDisponiveis,
  verificarTodosBipadosWMS,
  buscarStatusSeparacaoWMS,
  listarSequenciasBipadasWMS,
  ItemSeparacao,
  registerUserActivity,
  marcarSeparacaoIniciada,
  marcarSeparacaoFinalizada,
  limparSeparacao,
} from '@/services/api';
import { useSession } from '@/hooks/useSession';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface ItemComBipe extends ItemSeparacao {
  BIPADO: number;
  SEQUENCIA: number;
}

interface ProgressoItem {
  nutarefa: number;
  sequencia: number;
  key: string;
  BIPADO: number;
  enderecoBipado: boolean;
  etapa?: string;
  salvoEm: number;
}

type Etapa = 'ENDERECO' | 'LOTE' | 'CODIGO';

type StatusDestino =
  | 'IDLE'
  | 'VERIFICANDO'
  | 'LIVRE'
  | 'OCUPADO'
  | 'NAO_ENCONTRADO'
  | 'ERRO';

const POLLING_MS = 5000;

const PROGRESSO_KEY = (nutarefa: number, sequencia: number) =>
  `@separacao_progresso_${nutarefa}_${sequencia}`;

function formatarEndereco(endereco: string): string {
  if (!endereco) return '';
  const digits = endereco.replace(/\D/g, '');
  const partes = [
    digits.slice(0, 2),
    digits.slice(2, 4),
    digits.slice(4, 6),
    digits.slice(6, 8),
    digits.slice(8, 11),
  ].filter(Boolean);
  return partes.join('.');
}

const SQL_ITEM_SEPARACAO = (nutarefa: number, sequencia: number) => `
  SELECT
      ITT.NUTAREFA,
      ITT.SEQUENCIA,
      ISNULL(TSEP.NUNOTA, 0)                 AS NUNOTA,
      ISNULL(TSEP.ORDEMCARGA, 0)             AS OC,
      ISNULL(TSEP.NUSEPARACAO, 0)            AS NUSEPARACAO,
      ITT.CODPROD,
      ISNULL(P.DESCRPROD, '')                AS DESCRPROD,
      ISNULL(P.REFERENCIA, '')               AS REFERENCIA,
      ITT.CONTROLE                           AS LOTE,
      ITT.CODENDORIGEM,
      ISNULL(ENDORIG.ENDERECO, '')           AS ENDERECO,
      ISNULL(EST.CODVOL, '')                 AS UNIDADE_ESTOQUE,
      ISNULL(EST.ESTOQUE, 0)                 AS ESTOQUE,
      ISNULL(EST.SAIDASPEND, 0)              AS SAIDASPEND,
      UPPER(ISNULL(ITT.CODVOLORIG, 'UN'))    AS CODVOLORIG,
      ISNULL(VOA.CODBARRA, '')               AS CODBARRA,
      ISNULL(VOA.QUANTIDADE, 1)              AS QTD_POR_UNIDADE,
      ISNULL(ITT.QTDORIG, 0)                 AS QTD_BIPAR,
      CASE
          WHEN EST.CODEND IS NULL THEN 1
          WHEN ISNULL(ITT.QTDORIG, 0) > ISNULL(EST.ESTOQUE, 0) THEN 1
          WHEN UPPER(ISNULL(EST.CODVOL, '')) <> UPPER(ISNULL(ITT.CODVOLORIG, 'UN')) THEN 1
          ELSE 0
      END AS BLOQUEADO
  FROM SANKHYA.TGWITT ITT
  INNER JOIN SANKHYA.TGWSEP TSEP
      ON TSEP.NUTAREFA = ITT.NUTAREFA
  LEFT JOIN SANKHYA.TGWEST EST
      ON EST.CODEND   = ITT.CODENDORIGEM
     AND EST.CODPROD  = ITT.CODPROD
     AND EST.CONTROLE = ITT.CONTROLE
  LEFT JOIN SANKHYA.TGFPRO P
      ON P.CODPROD = ITT.CODPROD
  LEFT JOIN SANKHYA.TGWEND ENDORIG
      ON ENDORIG.CODEND = ITT.CODENDORIGEM
  LEFT JOIN SANKHYA.TGFVOA VOA
      ON VOA.CODPROD = ITT.CODPROD
     AND VOA.CODVOL  = UPPER(ISNULL(ITT.CODVOLORIG, 'UN'))
  WHERE ITT.NUTAREFA  = ${Number(nutarefa)}
    AND ITT.SEQUENCIA = ${Number(sequencia)}
`;

async function carregarItemSeparacaoLocal(
  nutarefa: number,
  sequencia: number
): Promise<{
  podeSeparar: boolean;
  item: ItemSeparacao | null;
  motivo: string | null;
}> {
  const result = await queryJson('DbExplorerSP.executeQuery', {
    sql: SQL_ITEM_SEPARACAO(nutarefa, sequencia),
  });

  const rows: any[] = result?.rows ?? [];

  if (rows.length === 0) {
    return {
      podeSeparar: false,
      item: null,
      motivo: 'Item não encontrado na TGWITT para esta sequência.',
    };
  }

  const row = rows[0];

  const item: ItemSeparacao = {
    NUTAREFA: Number(row[0]) || 0,
    NUNOTA: Number(row[2]) || 0,
    OC: Number(row[3]) || 0,
    NUSEPARACAO: Number(row[4]) || 0,
    CODPROD: Number(row[5]) || 0,
    DESCRPROD: row[6] || '',
    REFERENCIA: row[7] || '',
    LOTE: row[8] || '',
    CODENDORIGEM: Number(row[9]) || 0,
    ENDERECO: row[10] || '',
    UNIDADE_ESTOQUE: row[11] || '',
    ESTOQUE: Number(row[12]) || 0,
    SAIDASPEND: Number(row[13]) || 0,
    CODVOLORIG: row[14] || 'UN',
    CODBARRA: row[15] || '',
    QTD_POR_UNIDADE: Number(row[16]) || 1,
    QTD_BIPAR: Number(row[17]) || 0,
    BLOQUEADO: Number(row[18]) || 0,
  };

  if (item.BLOQUEADO === 1) {
    if (
      item.UNIDADE_ESTOQUE &&
      item.CODVOLORIG &&
      item.UNIDADE_ESTOQUE.toUpperCase() !== item.CODVOLORIG.toUpperCase()
    ) {
      return {
        podeSeparar: false,
        item,
        motivo:
          `Estoque no endereço está em "${item.UNIDADE_ESTOQUE}" ` +
          `mas a separação pede "${item.CODVOLORIG}". ` +
          `Faça o ajuste/ressuprimento na unidade correta.`,
      };
    }
    return {
      podeSeparar: false,
      item,
      motivo:
        'Estoque insuficiente no endereço de origem. Faça ressuprimento ou ajuste antes de separar.',
    };
  }

  return { podeSeparar: true, item, motivo: null };
}

export default function SeparacaoItemScreen() {
  const router = useRouter();
  const { session, loading: sessionLoading } = useSession();
  const params = useLocalSearchParams<{
    nutarefa: string;
    sequencia: string;
    nunota: string;
    ordemCarga: string;
  }>();

  const nutarefa = Number(params.nutarefa) || 0;
  const [sequencia, setSequencia] = useState(Number(params.sequencia) || 0);

  const [itemAtivo, setItemAtivo] = useState<ItemComBipe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [concluindo, setConcluindo] = useState(false);
  const [rejeitando, setRejeitando] = useState(false);

  const [statusItem, setStatusItem] = useState<'A' | 'S' | 'C' | null>(null);

  const [itemFinalizadoAguardandoProximo, setItemFinalizadoAguardandoProximo] =
    useState(false);
  const [avancando, setAvancando] = useState(false);
  const [autoAvancando, setAutoAvancando] = useState(false);

  const [todosBipados, setTodosBipados] = useState(false);
  const [aguardandoOutros, setAguardandoOutros] = useState(false);

  const [etapa, setEtapa] = useState<Etapa>('ENDERECO');
  const [enderecoBipado, setEnderecoBipado] = useState(false);

  const [endereco, setEndereco] = useState('');
  const [lote, setLote] = useState('');
  const [codigoBarras, setCodigoBarras] = useState('');

  const [enderecoDestino, setEnderecoDestino] = useState('');
  const [modalDestinoVisivel, setModalDestinoVisivel] = useState(false);

  const [statusDestino, setStatusDestino] = useState<StatusDestino>('IDLE');
  const [descrDestino, setDescrDestino] = useState<string>('');
  const [erroVerificacao, setErroVerificacao] = useState<string | null>(null);

  const inputEnderecoRef = useRef<TextInput>(null);
  const inputLoteRef = useRef<TextInput>(null);
  const inputCaptureRef = useRef<TextInput>(null);

  const bufferEnderecoRef = useRef('');
  const bufferLoteRef = useRef('');
  const bufferRef = useRef('');

  const bufferEnderecoTimerRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferLoteTimerRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const bipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const carregandoRef = useRef(false);
  const seqCarregadaRef = useRef<number | null>(null);

  // Ref para disparar o "Próximo Item" automaticamente após o último bipe
  const handleProximoItemRef = useRef<null | (() => Promise<void>)>(null);

  const etapaRef = useRef<Etapa>('ENDERECO');
  useEffect(() => {
    etapaRef.current = etapa;
  }, [etapa]);

  // ==================== BOTÃO VOLTAR (ANDROID) ====================

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        Alert.alert(
          'Atenção',
          'Para sair da separação, use o botão Rejeitar.',
          [{ text: 'OK', style: 'default' }]
        );
        return true;
      };

      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        onBackPress
      );

      return () => subscription.remove();
    }, [])
  );

  // ==================== PERSISTÊNCIA ====================

  const salvarProgressoItemAtual = useCallback(
    async (bipado: number, etapaAtual: Etapa, endBipado: boolean) => {
      if (!nutarefa || !sequencia || !itemAtivo) return;
      try {
        const progresso: ProgressoItem = {
          nutarefa,
          sequencia,
          key: `${itemAtivo.CODPROD}-${itemAtivo.LOTE}`,
          BIPADO: bipado,
          enderecoBipado: endBipado,
          etapa: etapaAtual,
          salvoEm: Date.now(),
        };
        await AsyncStorage.setItem(
          PROGRESSO_KEY(nutarefa, sequencia),
          JSON.stringify(progresso)
        );
      } catch (err) {
        console.warn('⚠️ Não foi possível salvar progresso:', err);
      }
    },
    [nutarefa, sequencia, itemAtivo]
  );

  const carregarProgressoItem = useCallback(async (): Promise<{
    bipado: number;
    enderecoBipado: boolean;
    etapaSalva?: Etapa;
  }> => {
    if (!nutarefa || !sequencia) {
      return { bipado: 0, enderecoBipado: false };
    }
    try {
      const raw = await AsyncStorage.getItem(
        PROGRESSO_KEY(nutarefa, sequencia)
      );
      if (!raw) return { bipado: 0, enderecoBipado: false };
      const parsed: ProgressoItem = JSON.parse(raw);
      return {
        bipado: parsed.BIPADO ?? 0,
        enderecoBipado: parsed.enderecoBipado ?? false,
        etapaSalva: parsed.etapa as Etapa | undefined,
      };
    } catch (err) {
      console.warn('⚠️ Não foi possível carregar progresso:', err);
      return { bipado: 0, enderecoBipado: false };
    }
  }, [nutarefa, sequencia]);

  const limparProgressoItem = useCallback(async (n: number, s: number) => {
    try {
      await AsyncStorage.removeItem(PROGRESSO_KEY(n, s));
    } catch (err) {
      console.warn('⚠️ Não foi possível limpar progresso:', err);
    }
  }, []);

  // ==================== FOCO ====================

  const focarCapture = useCallback(() => {
    setTimeout(() => {
      inputCaptureRef.current?.focus();
    }, 50);
  }, []);

  const focarEtapaAtual = useCallback((etapaAtual: Etapa) => {
    setTimeout(() => {
      if (etapaAtual === 'ENDERECO') inputEnderecoRef.current?.focus();
      else if (etapaAtual === 'LOTE') inputLoteRef.current?.focus();
      else inputCaptureRef.current?.focus();
    }, 100);
  }, []);

  const resetarFormulario = useCallback(() => {
    setEtapa('ENDERECO');
    setEnderecoBipado(false);
    setEndereco('');
    setLote('');
    setCodigoBarras('');
    setStatusItem(null);
    setItemFinalizadoAguardandoProximo(false);
    setAutoAvancando(false);
    bufferEnderecoRef.current = '';
    bufferLoteRef.current = '';
    bufferRef.current = '';
    seqCarregadaRef.current = null;
    if (bipTimerRef.current) {
      clearTimeout(bipTimerRef.current);
      bipTimerRef.current = null;
    }
    if (bufferLoteTimerRef.current) clearTimeout(bufferLoteTimerRef.current);
    if (bufferEnderecoTimerRef.current)
      clearTimeout(bufferEnderecoTimerRef.current);
  }, []);

  // ==================== POLLING ====================

  const pararPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  const iniciarPollingTodosBipados = useCallback(() => {
    pararPolling();
    pollingRef.current = setInterval(async () => {
      try {
        const status = await verificarTodosBipadosWMS(nutarefa);
        if (status.todosBipados) {
          pararPolling();
          setTodosBipados(true);
          setAguardandoOutros(false);
          Alert.alert(
            'Todos os itens foram bipados ✅',
            'A tarefa está pronta. Clique em Concluir para movimentar o estoque.',
            [{ text: 'OK' }]
          );
        }
      } catch (err) {
        console.warn('⚠️ Falha no polling de todos bipados:', err);
      }
    }, POLLING_MS);
  }, [nutarefa, pararPolling]);

  useEffect(() => {
    return () => {
      pararPolling();
    };
  }, [pararPolling]);

  // ==================== CARREGAR ITEM ====================

  const carregar = useCallback(
    async (seq: number) => {
      if (carregandoRef.current) {
        console.log(
          '⏭️ carregar() já em andamento — ignorando chamada duplicada'
        );
        return;
      }
      carregandoRef.current = true;

      if (!nutarefa || !seq) {
        setError('Tarefa/sequência inválida');
        setLoading(false);
        carregandoRef.current = false;
        return;
      }

      if (!session?.username) {
        setError('Sessão não disponível');
        setLoading(false);
        carregandoRef.current = false;
        return;
      }

      try {
        setLoading(true);
        setError(null);
        setAguardandoOutros(false);
        setItemFinalizadoAguardandoProximo(false);
        setAutoAvancando(false);
        pararPolling();

        const statusExistente = await buscarStatusSeparacaoWMS(nutarefa, seq);

        if (statusExistente === 'S') {
          console.log(
            `⏭️ Item ${seq} já está STATUS='S' — pulando para o próximo.`
          );
          await limparProgressoItem(nutarefa, seq);
          carregandoRef.current = false;
          await tentarProximoItem();
          return;
        }

        await marcarSeparacaoIniciada(nutarefa, seq, session.username);
        await iniciarSeparacaoWMS(nutarefa, seq);

        setStatusItem('A');

        const validacao = await carregarItemSeparacaoLocal(nutarefa, seq);

        if (!validacao.item) {
          setError(validacao.motivo ?? 'Item não encontrado.');
          return;
        }

        if (!validacao.podeSeparar) {
          setError(validacao.motivo ?? 'Não é possível separar este item.');
          return;
        }

        const { bipado, enderecoBipado: endBipado, etapaSalva } =
          await carregarProgressoItem();

        const itemComProgresso: ItemComBipe = {
          ...validacao.item,
          SEQUENCIA: seq,
          BIPADO: Math.min(bipado, validacao.item.QTD_BIPAR),
        };

        setItemAtivo(itemComProgresso);
        setEnderecoBipado(endBipado);

        const jaCompleto =
          itemComProgresso.BIPADO >= itemComProgresso.QTD_BIPAR &&
          itemComProgresso.QTD_BIPAR > 0;

        setItemFinalizadoAguardandoProximo(jaCompleto);

        if (jaCompleto) {
          setStatusItem('S');
        }

        const itemPendente =
          itemComProgresso.BIPADO < itemComProgresso.QTD_BIPAR;

        const etapaValida =
          etapaSalva === 'ENDERECO' ||
          etapaSalva === 'LOTE' ||
          etapaSalva === 'CODIGO';

        if (itemPendente && etapaValida) {
          setEtapa(etapaSalva as Etapa);
        } else {
          setEtapa(endBipado ? 'LOTE' : 'ENDERECO');
        }
      } catch (err) {
        console.error('❌ Erro ao carregar item:', err);
        setError(err instanceof Error ? err.message : 'Erro ao carregar item');
      } finally {
        setLoading(false);
        carregandoRef.current = false;
        bufferEnderecoRef.current = '';
        bufferLoteRef.current = '';
        bufferRef.current = '';
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      nutarefa,
      session?.username,
      carregarProgressoItem,
      limparProgressoItem,
      pararPolling,
    ]
  );

  // ==================== PRÓXIMO ITEM ====================

  const tentarProximoItem = useCallback(async () => {
    const status = await verificarTodosBipadosWMS(nutarefa);

    if (status.todosBipados) {
      setTodosBipados(true);
      setAguardandoOutros(false);
      setItemAtivo(null);
      setStatusItem(null);
      setItemFinalizadoAguardandoProximo(false);
      pararPolling();
      return;
    }

    const proximos = await listarProximosItensDisponiveis(nutarefa);

    if (proximos.length > 0) {
      const proximaSeq = proximos[0].SEQUENCIA;
      console.log(
        `➡️ Próximo item livre: SEQ ${proximaSeq} (Ref ${proximos[0].REFERENCIA} / Lote ${proximos[0].LOTE})`
      );
      resetarFormulario();
      setSequencia(proximaSeq);
      await carregar(proximaSeq);
      return;
    }

    setItemAtivo(null);
    setStatusItem(null);
    setItemFinalizadoAguardandoProximo(false);
    setAguardandoOutros(true);
    iniciarPollingTodosBipados();
  }, [
    nutarefa,
    pararPolling,
    resetarFormulario,
    carregar,
    iniciarPollingTodosBipados,
  ]);

  useEffect(() => {
    if (sessionLoading) return;

    if (!session?.username) {
      setError('Sessão não disponível');
      setLoading(false);
      return;
    }

    if (seqCarregadaRef.current === sequencia) {
      console.log(
        `⏭️ Seq ${sequencia} já foi carregada — ignorando useEffect duplicado`
      );
      return;
    }
    seqCarregadaRef.current = sequencia;

    carregar(sequencia);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoading, session?.username, sequencia, nutarefa]);

  useEffect(() => {
    return () => {
      if (bipTimerRef.current) clearTimeout(bipTimerRef.current);
      if (bufferLoteTimerRef.current) clearTimeout(bufferLoteTimerRef.current);
      if (bufferEnderecoTimerRef.current)
        clearTimeout(bufferEnderecoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (sessionLoading || loading || error || !itemAtivo) return;
    if (itemAtivo.BIPADO >= itemAtivo.QTD_BIPAR) return;
    focarEtapaAtual(etapa);
  }, [sessionLoading, loading, error, etapa, itemAtivo, focarEtapaAtual]);

  useFocusEffect(
    useCallback(() => {
      if (!sessionLoading && !loading && !error && itemAtivo) {
        if (itemAtivo.BIPADO >= itemAtivo.QTD_BIPAR) return;
        focarEtapaAtual(etapa);
      }
    }, [sessionLoading, loading, error, etapa, itemAtivo, focarEtapaAtual])
  );

  // ==================== FLUXO DE BIPAGEM ====================

  const itemAtivoCompleto =
    !!itemAtivo && itemAtivo.BIPADO >= itemAtivo.QTD_BIPAR;

  const onChangeEndereco = (texto: string) => {
    const fmt = formatarEndereco(texto);
    setEndereco(fmt);
    bufferEnderecoRef.current = fmt;

    if (bufferEnderecoTimerRef.current)
      clearTimeout(bufferEnderecoTimerRef.current);
    if (!fmt) return;

    bufferEnderecoTimerRef.current = setTimeout(() => {
      const valor = bufferEnderecoRef.current;
      bufferEnderecoRef.current = '';
      confirmarEndereco(valor);
      setTimeout(() => inputEnderecoRef.current?.focus(), 50);
    }, 120);
  };

  const onChangeLote = (texto: string) => {
    const limpo = texto.replace(/\s/g, '');
    setLote(limpo);
    bufferLoteRef.current = limpo;

    if (bufferLoteTimerRef.current) clearTimeout(bufferLoteTimerRef.current);
    if (!limpo) return;

    bufferLoteTimerRef.current = setTimeout(() => {
      const valor = bufferLoteRef.current;
      bufferLoteRef.current = '';
      confirmarLote(valor);
      setTimeout(() => inputLoteRef.current?.focus(), 50);
    }, 120);
  };

  // ==================== ETAPA 1: ENDEREÇO (1x) ====================

  const confirmarEndereco = (valorInformado?: string) => {
    registerUserActivity();

    if (!itemAtivo) {
      Alert.alert('Atenção', 'Nenhum item ativo para separar.');
      return;
    }

    if (enderecoBipado) {
      setEtapa('LOTE');
      return;
    }

    const valorDigitado = (
      valorInformado ??
      bufferEnderecoRef.current ??
      endereco
    ).trim();
    const esperado = (itemAtivo.ENDERECO || '').trim();

    if (!valorDigitado) {
      Alert.alert('Endereço', 'Bipe o endereço.');
      inputEnderecoRef.current?.focus();
      return;
    }

    if (!esperado) {
      Alert.alert(
        'Endereço sem cadastro',
        'Este item está sem ENDERECO no cadastro (TGWEND). Verifique no Sankhya.'
      );
      return;
    }

    const ok =
      formatarEndereco(valorDigitado) === formatarEndereco(esperado);

    if (!ok) {
      Alert.alert(
        'Endereço inválido',
        `Esperado: ${formatarEndereco(esperado)}\nBipado: ${formatarEndereco(
          valorDigitado
        )}`
      );
      setEndereco('');
      bufferEnderecoRef.current = '';
      setTimeout(() => inputEnderecoRef.current?.focus(), 100);
      return;
    }

    bufferEnderecoRef.current = '';
    setEndereco(''); // ⬅️ LIMPA O INPUT
    setEnderecoBipado(true);
    salvarProgressoItemAtual(itemAtivo.BIPADO, 'LOTE', true);
    setEtapa('LOTE');
    setTimeout(() => inputLoteRef.current?.focus(), 100);
  };

  // ==================== ETAPA 2: LOTE (Nx) ====================

  const confirmarLote = (valorInformado?: string) => {
    registerUserActivity();

    if (!itemAtivo) {
      Alert.alert('Atenção', 'Nenhum item ativo para separar.');
      return;
    }

    if (itemAtivoCompleto) {
      Alert.alert('Item já completo', 'Este item já foi bipado.');
      return;
    }

    const valorBruto = (
      valorInformado ??
      bufferLoteRef.current ??
      lote
    ).trim();
    const valor = valorBruto.toUpperCase();
    const esperado = (itemAtivo.LOTE || '').trim().toUpperCase();

    if (!valor) {
      Alert.alert('Lote', 'Bipe o lote.');
      inputLoteRef.current?.focus();
      return;
    }

    if (!esperado) {
      Alert.alert(
        'Lote sem cadastro',
        'Este item está sem CONTROLE na TGWITT. Verifique no Sankhya.'
      );
      return;
    }

    if (valor !== esperado) {
      Alert.alert(
        'Lote inválido',
        `Esperado: ${itemAtivo.LOTE}\nBipado: ${valorBruto}`
      );
      setLote('');
      bufferLoteRef.current = '';
      setTimeout(() => inputLoteRef.current?.focus(), 100);
      return;
    }

    bufferLoteRef.current = '';
    setLote(''); // ⬅️ LIMPA O INPUT
    setEtapa('CODIGO');
    setTimeout(() => inputCaptureRef.current?.focus(), 100);
  };

  // ==================== ETAPA 3: CÓDIGO DE BARRAS (Nx) ====================

  // Retorna o rótulo curto com artigo correto: "o PL", "a CX", "a UN"
  const rotuloUnidade = (): string => {
    const vol = (itemAtivo?.CODVOLORIG || 'UN').toUpperCase();
    if (vol === 'PL') return 'o PL';
    if (vol === 'CX') return 'a CX';
    return 'a UN';
  };

  // Retorna apenas a sigla da unidade: "PL", "CX", "UN"
  const siglaUnidade = (): string => {
    const vol = (itemAtivo?.CODVOLORIG || 'UN').toUpperCase();
    return vol || 'UN';
  };

  const confirmarCodigo = (codigoInformado?: string) => {
    registerUserActivity();

    if (bipTimerRef.current) {
      clearTimeout(bipTimerRef.current);
      bipTimerRef.current = null;
    }

    if (!itemAtivo) {
      setCodigoBarras('');
      bufferRef.current = '';
      Alert.alert('Atenção', 'Nenhum item ativo para separar.');
      focarCapture();
      return;
    }

    if (itemAtivoCompleto) {
      setCodigoBarras('');
      bufferRef.current = '';
      Alert.alert(
        'Item já completo',
        `Ref ${itemAtivo.REFERENCIA} / Lote ${itemAtivo.LOTE} já foi bipado (${itemAtivo.BIPADO}/${itemAtivo.QTD_BIPAR}).`
      );
      focarCapture();
      return;
    }

    const codigo = (
      codigoInformado ??
      bufferRef.current ??
      codigoBarras
    ).trim();
    const esperado = (itemAtivo.CODBARRA || '').trim();

    setCodigoBarras('');
    bufferRef.current = '';

    if (!codigo) {
      Alert.alert(
        `Bipe ${rotuloUnidade()}`,
        `Bipe ${rotuloUnidade()} (${siglaUnidade()}).`
      );
      focarCapture();
      return;
    }

    if (!esperado) {
      Alert.alert(
        'Produto sem código de barras',
        `Este item está sem CODBARRA cadastrado na TGFVOA para a unidade "${itemAtivo.CODVOLORIG}". Verifique no Sankhya.`
      );
      focarCapture();
      return;
    }

    if (codigo !== esperado) {
      Alert.alert(
        `Bipe ${rotuloUnidade()} inválido`,
        `Esperado: ${itemAtivo.CODBARRA}\nBipado: ${codigo}`
      );
      focarCapture();
      return;
    }

    const novoBipado = Math.min(itemAtivo.BIPADO + 1, itemAtivo.QTD_BIPAR);

    const itemAtualizado: ItemComBipe = {
      ...itemAtivo,
      BIPADO: novoBipado,
    };

    setItemAtivo(itemAtualizado);
    salvarProgressoItemAtual(novoBipado, 'LOTE', true);

    if (novoBipado >= itemAtivo.QTD_BIPAR) {
      setItemFinalizadoAguardandoProximo(true);
      setStatusItem('S');
      console.log(
        `🅢 Item ${itemAtivo.SEQUENCIA} bipado completo (${novoBipado}/${itemAtivo.QTD_BIPAR}) — avançando automaticamente`
      );

      // Auto-avanço: dispara o "Próximo Item" após o último bipe
      setAutoAvancando(true);
      setTimeout(() => {
        handleProximoItemRef.current?.();
      }, 400);
      return;
    }

    setEtapa('LOTE');
    setTimeout(() => inputLoteRef.current?.focus(), 100);
  };

  // ==================== PRÓXIMO ITEM ====================

  const handleProximoItem = useCallback(async () => {
    if (!itemAtivo) return;
    // Permite o auto-avanço, mas evita duplicidade em clique manual
    if (avancando && !autoAvancando) return;

    pararPolling();

    if (itemAtivo.BIPADO < itemAtivo.QTD_BIPAR) {
      Alert.alert(
        'Item incompleto',
        `Bipe todas as unidades deste item antes de avançar (${itemAtivo.BIPADO}/${itemAtivo.QTD_BIPAR}).`
      );
      return;
    }

    try {
      setAvancando(true);

      const volumes = `${itemAtivo.BIPADO} / ${itemAtivo.QTD_BIPAR}`;

      await marcarSeparacaoFinalizada(
        nutarefa,
        itemAtivo.SEQUENCIA,
        volumes
      );
      setStatusItem('S');
      console.log(
        `🅢 Item ${itemAtivo.SEQUENCIA} → STATUS='S' + VOLUMES="${volumes}"`
      );

      await limparProgressoItem(nutarefa, itemAtivo.SEQUENCIA);

      setItemFinalizadoAguardandoProximo(false);

      await tentarProximoItem();
    } catch (err) {
      console.error('❌ Erro ao avançar para o próximo item:', err);
      Alert.alert(
        'Erro',
        err instanceof Error
          ? err.message
          : 'Não foi possível finalizar a bipagem do item.'
      );
    } finally {
      setAvancando(false);
      setAutoAvancando(false);
    }
  }, [
    itemAtivo,
    avancando,
    autoAvancando,
    nutarefa,
    limparProgressoItem,
    tentarProximoItem,
    pararPolling,
  ]);

  // Sincroniza a ref com o handleProximoItem mais recente
  useEffect(() => {
    handleProximoItemRef.current = handleProximoItem;
  }, [handleProximoItem]);

  // ==================== CONCLUIR ====================

  const handleConcluir = async () => {
    pararPolling();
    if (!todosBipados || concluindo) return;

    if (!session?.username) {
      Alert.alert('Erro', 'Sessão inválida. Faça login novamente.');
      return;
    }

    setEnderecoDestino('');
    setStatusDestino('IDLE');
    setDescrDestino('');
    setErroVerificacao(null);
    setModalDestinoVisivel(true);
  };

  const confirmarConclusao = async () => {
    const digitos = enderecoDestino.replace(/\D/g, '');
    if (digitos.length !== 6) {
      Alert.alert('Endereço inválido', 'Digite 6 dígitos (XX.XX.XX).');
      return;
    }

    const enderecoFormatado = `${digitos.slice(0, 2)}.${digitos.slice(
      2,
      4
    )}.${digitos.slice(4, 6)}`;

    try {
      setStatusDestino('VERIFICANDO');
      setErroVerificacao(null);
      setDescrDestino('');

      const check = await verificarEnderecoLivre(enderecoFormatado);

      if (check.codend === null) {
        setStatusDestino('NAO_ENCONTRADO');
        Alert.alert(
          'Endereço não encontrado',
          `O endereço ${enderecoFormatado} não existe na TGWEND (ou não está ativo/analítico). Digite outro endereço.`
        );
        return;
      }

      if (!check.livre) {
        setStatusDestino('OCUPADO');
        setDescrDestino(check.descr);
        Alert.alert(
          'Endereço ocupado',
          `O endereço ${enderecoFormatado}${
            check.descr ? ` (${check.descr})` : ''
          } já está ocupado (estoque, pendência ou tarefa em andamento).\n\nDigite outro endereço de destino.`
        );
        return;
      }

      setStatusDestino('LIVRE');
      setDescrDestino(check.descr);

      setModalDestinoVisivel(false);
      await executarConclusao(enderecoFormatado, check.codend);
    } catch (err) {
      console.error(
        '❌ Erro ao verificar/concluir endereço de destino:',
        err
      );
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível verificar o endereço de destino.';
      setStatusDestino('ERRO');
      setErroVerificacao(msg);
      Alert.alert('Erro', msg);
    }
  };

  const executarConclusao = async (
    enderecoFormatado: string,
    codendJaResolvido?: number
  ) => {
    try {
      setConcluindo(true);

      const codendNovo =
        codendJaResolvido ??
        (await buscarCodEndPorEndereco(enderecoFormatado));

      if (!codendNovo) {
        Alert.alert(
          'Endereço não encontrado',
          `Não encontrei o endereço ${enderecoFormatado} na TGWEND. Verifique e tente novamente.`
        );
        setConcluindo(false);
        return;
      }

      const sequencias = await listarSequenciasBipadasWMS(nutarefa);

      if (sequencias.length === 0) {
        Alert.alert(
          'Nenhum item bipado',
          'Nenhuma sequência foi bipada ainda. Não é possível concluir.'
        );
        setConcluindo(false);
        return;
      }

      console.log(
        `🚚 Concluindo tarefa ${nutarefa} → doca ${enderecoFormatado} (CODEND=${codendNovo})`
      );
      console.log(`📦 Sequências a mover: ${sequencias.join(', ')}`);

      for (const seq of sequencias) {
        const itemDb = await buscarItemTarefaWMS(nutarefa, seq);
        if (!itemDb) {
          console.warn(`⚠️ Item SEQ ${seq} não encontrado na TGWITT — pulando.`);
          continue;
        }

        await moverEstoqueItemWMS({
          NUTAREFA: nutarefa,
          SEQUENCIA: seq,
          CODPROD: itemDb.CODPROD,
          CONTROLE: itemDb.CONTROLE,
          CODEND_ANTERIOR: itemDb.CODENDDESTINO,
          CODEND_NOVO: codendNovo,
          QTDDEST: itemDb.QTDDEST,
        });

        await limparProgressoItem(nutarefa, seq);
      }

      const todosOk = await verificarTodosItensFinalizadosWMS(nutarefa);

      if (todosOk) {
        let nuseparacao = 0;
        if (itemAtivo) {
          nuseparacao = itemAtivo.NUSEPARACAO;
        } else {
          const res = await queryJson('DbExplorerSP.executeQuery', {
            sql: `
              SELECT TOP 1 ISNULL(NUSEPARACAO, 0)
              FROM SANKHYA.TGWSEP
              WHERE NUTAREFA = ${Number(nutarefa)}
            `,
          });
          nuseparacao = Number(res?.rows?.[0]?.[0] ?? 0) || 0;
        }

        if (nuseparacao > 0) {
          await finalizarTarefaWMS({
            NUTAREFA: nutarefa,
            NUSEPARACAO: nuseparacao,
          });
        }
      }

      setConcluindo(false);

      Alert.alert(
        'Separação concluída ✅',
        todosOk
          ? 'Estoque movimentado. Tarefa e Separação finalizadas.'
          : 'Itens movimentados. A tarefa será fechada automaticamente pela trigger.',
        [{ text: 'OK', onPress: () => router.replace('/(tabs)') }]
      );
    } catch (err) {
      console.error('❌ Erro ao concluir separação:', err);
      Alert.alert(
        'Erro',
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a separação.'
      );
      setConcluindo(false);
    }
  };

  // ==================== REJEITAR ====================

  const handleSair = () => {
    pararPolling();
    if (rejeitando) return;

    if (!itemAtivo) {
      Alert.alert('Atenção', 'Nenhum item ativo para rejeitar.');
      return;
    }

    if (statusItem === 'S' && itemFinalizadoAguardandoProximo) {
      Alert.alert(
        'Item já bipado',
        'Este item já foi bipado por completo. Aguarde o avanço automático ou clique em "Próximo Item".'
      );
      return;
    }

    if (statusItem === 'S') {
      Alert.alert(
        'Item já bipado',
        'Este item já foi bipado por completo e não pode mais ser rejeitado.'
      );
      return;
    }

    Alert.alert(
      'Sair da separação?',
      'Ao sair, o item atual será devolvido para a fila (rejeitado) e o progresso dos bipes dele será apagado. Os outros itens já bipados da tarefa NÃO serão afetados. Deseja continuar?',
      [
        { text: 'Ficar', style: 'cancel' },
        {
          text: 'Rejeitar',
          style: 'destructive',
          onPress: async () => {
            try {
              setRejeitando(true);

              await rejeitarSeparacaoWMS(nutarefa, itemAtivo.SEQUENCIA);
              console.log(
                `◀️ Item ${itemAtivo.SEQUENCIA} rejeitado (SITUACAO='A')`
              );

              await limparSeparacao(nutarefa, itemAtivo.SEQUENCIA);
              console.log(
                `🅲 STATUS='C' gravado na linha da SEQ ${itemAtivo.SEQUENCIA}`
              );

              await limparProgressoItem(nutarefa, itemAtivo.SEQUENCIA);
              console.log(`🗑️ Progresso apagado`);
            } catch (err) {
              console.error('❌ Erro ao rejeitar no TGWITT:', err);
              Alert.alert(
                'Erro',
                err instanceof Error
                  ? err.message
                  : 'Não foi possível rejeitar o item. Tente novamente.'
              );
              setRejeitando(false);
              return;
            }

            router.replace('/(tabs)');
          },
        },
      ]
    );
  };

  // ==================== RENDER ====================

  const carregandoGeral = sessionLoading || loading;

  if (carregandoGeral) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#FF9800" />
        <Text style={styles.loadingText}>Carregando item...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Ionicons name="warning" size={40} color="#D32F2F" />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity
          style={styles.retryButton}
          onPress={() => router.replace('/(tabs)')}
        >
          <Text style={styles.retryButtonText}>Voltar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!itemAtivo && aguardandoOutros && !todosBipados) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={{ width: 24 }} />
          <Text style={styles.headerTitle}>Separar Tarefa #{nutarefa}</Text>
          <View style={{ width: 24 }} />
        </View>

        <View style={styles.waitingContainer}>
          <ActivityIndicator size="large" color="#FF9800" />
          <Text style={styles.waitingTitle}>
            Aguardando os demais itens da tarefa
          </Text>
          <Text style={styles.waitingText}>
            Você bipou o que estava disponível. Ainda existem itens sendo
            separados por outros operadores.
            {'\n\n'}
            O botão Concluir será liberado automaticamente quando todos os
            itens da tarefa estiverem bipados.
          </Text>
        </View>
      </View>
    );
  }

  const etapaNumero =
    etapa === 'ENDERECO' ? '1' : etapa === 'LOTE' ? '2' : '3';
  const etapaNome =
    etapa === 'ENDERECO'
      ? 'Endereço'
      : etapa === 'LOTE'
      ? 'Lote'
      : 'Código de Barras';

  const rejeitarHabilitado =
    !!itemAtivo &&
    statusItem === 'A' &&
    !rejeitando &&
    !concluindo &&
    !itemFinalizadoAguardandoProximo;

  const proximoItemHabilitado =
    !!itemAtivo &&
    itemAtivoCompleto &&
    !avancando &&
    !concluindo &&
    !autoAvancando;

  return (
    <View style={styles.container}>
      {etapa === 'CODIGO' && itemAtivo && (
        <TextInput
          ref={inputCaptureRef}
          style={styles.captureInput}
          value={codigoBarras}
          onChangeText={(texto) => {
            const limpo = texto.replace(/\s/g, '');
            setCodigoBarras(limpo);
            bufferRef.current = limpo;

            if (bipTimerRef.current) {
              clearTimeout(bipTimerRef.current);
            }

            if (!limpo) return;

            bipTimerRef.current = setTimeout(() => {
              const valor = bufferRef.current;
              bufferRef.current = '';
              confirmarCodigo(valor);
            }, 120);
          }}
          autoCorrect={false}
          autoCapitalize="none"
          showSoftInputOnFocus={false}
          caretHidden
          contextMenuHidden
          selectTextOnFocus={false}
          blurOnSubmit={false}
          returnKeyType="done"
          onSubmitEditing={() => focarCapture()}
        />
      )}

      <View style={styles.header}>
        <View style={{ width: 24 }} />
        <Text style={styles.headerTitle}>
          Separar Tarefa #{nutarefa}
          {itemAtivo ? ` · Seq ${itemAtivo.SEQUENCIA}` : ''}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      <View style={styles.acoesContainer}>
        <TouchableOpacity
          style={[
            styles.rejeitarButton,
            !rejeitarHabilitado && styles.rejeitarButtonDisabled,
          ]}
          activeOpacity={0.8}
          disabled={!rejeitarHabilitado}
          onPress={handleSair}
          focusable={false}
          accessible={false}
        >
          {rejeitando ? (
            <ActivityIndicator size="small" color="white" />
          ) : (
            <>
              <Ionicons name="close-circle-outline" size={20} color="white" />
              <Text style={styles.acaoButtonText}>
                {statusItem === 'S' && itemFinalizadoAguardandoProximo
                  ? 'Aguard. Próximo'
                  : statusItem === 'S'
                  ? 'Item já bipado'
                  : 'Rejeitar'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.concluirButtonTop,
            (!todosBipados || concluindo) && styles.concluirButtonDisabled,
          ]}
          activeOpacity={0.8}
          disabled={!todosBipados || concluindo}
          onPress={handleConcluir}
          focusable={false}
          accessible={false}
        >
          {concluindo ? (
            <ActivityIndicator size="small" color="white" />
          ) : (
            <>
              <Ionicons
                name="checkmark-done-circle"
                size={20}
                color="white"
              />
              <Text style={styles.acaoButtonText}>Concluir</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {itemAtivo && (
        <>
          <View style={styles.infoBar}>
            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Pedido</Text>
              <Text style={styles.infoValue}>
                {itemAtivo.NUNOTA ?? params.nunota}
              </Text>
            </View>
            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>OC</Text>
              <Text style={styles.infoValue}>
                {itemAtivo.OC ?? params.ordemCarga}
              </Text>
            </View>
            <View style={styles.infoCol}>
              <Text style={styles.infoLabel}>Qtd. bipar</Text>
              <Text style={[styles.infoValue, styles.infoValueQtd]}>
                {`${itemAtivo.BIPADO}/${itemAtivo.QTD_BIPAR} ${
                  itemAtivo.CODVOLORIG || ''
                }`}
              </Text>
            </View>
          </View>

          <View style={styles.itemInfoBar}>
            <View style={styles.itemInfoCol}>
              <Text style={styles.itemInfoLabel}>Código</Text>
              <Text style={styles.itemInfoValue} numberOfLines={1}>
                {itemAtivo.CODPROD}
              </Text>
            </View>
            <View style={styles.itemInfoCol}>
              <Text style={styles.itemInfoLabel}>Lote</Text>
              <Text style={styles.itemInfoValue} numberOfLines={1}>
                {itemAtivo.LOTE || '-'}
              </Text>
            </View>
            <View style={[styles.itemInfoCol, styles.itemInfoColEndereco]}>
              <Text style={styles.itemInfoLabel}>Endereço</Text>
              <Text style={styles.itemInfoValue}>
                {formatarEndereco(itemAtivo.ENDERECO) || '-'}
              </Text>
            </View>
          </View>

          <View style={styles.descricaoBar}>
            <Ionicons name="cube-outline" size={16} color="#E65100" />
            <Text style={styles.descricaoText} numberOfLines={2}>
              {itemAtivo.DESCRPROD || 'Sem descrição'}
            </Text>
          </View>

          <View style={styles.formContainer}>
            <View style={styles.etapaHeader}>
              <Text style={styles.etapaLabel}>
                {itemAtivoCompleto
                  ? 'Item finalizado'
                  : `Etapa ${etapaNumero} de 3`}
              </Text>
              <Text style={styles.etapaNome}>
                {itemAtivoCompleto
                  ? 'Avançando automaticamente...'
                  : etapa === 'ENDERECO'
                  ? enderecoBipado
                    ? 'Endereço OK ✓'
                    : 'Bipe o endereço (1x)'
                  : `Bipe ${rotuloUnidade()} · Ciclo ${
                      itemAtivo.BIPADO + 1
                    } de ${itemAtivo.QTD_BIPAR}`}
              </Text>
            </View>

            {!itemAtivoCompleto && etapa === 'ENDERECO' && (
              <View style={styles.formRow}>
                <Ionicons name="location-outline" size={18} color="#FF9800" />
                <Text style={styles.formLabel}>Endereço:</Text>
                <TextInput
                  ref={inputEnderecoRef}
                  style={styles.formInputLote}
                  placeholder="Bipe o endereço"
                  placeholderTextColor="#999"
                  value={endereco}
                  onChangeText={onChangeEndereco}
                  autoCorrect={false}
                  autoCapitalize="none"
                  showSoftInputOnFocus={false}
                  caretHidden
                  contextMenuHidden
                  selectTextOnFocus={false}
                  blurOnSubmit={false}
                  editable={!itemAtivoCompleto && !enderecoBipado}
                />
              </View>
            )}

            {!itemAtivoCompleto && etapa === 'LOTE' && (
              <View style={styles.formRow}>
                <Ionicons name="barcode-outline" size={18} color="#FF9800" />
                <Text style={styles.formLabel}>Lote:</Text>
                <TextInput
                  ref={inputLoteRef}
                  style={styles.formInputLote}
                  placeholder="Bipe o lote"
                  placeholderTextColor="#999"
                  value={lote}
                  onChangeText={onChangeLote}
                  autoCorrect={false}
                  autoCapitalize="characters"
                  showSoftInputOnFocus={false}
                  caretHidden
                  contextMenuHidden
                  selectTextOnFocus={false}
                  blurOnSubmit={false}
                  editable={!itemAtivoCompleto}
                />
              </View>
            )}

            {!itemAtivoCompleto && etapa === 'CODIGO' && (
              <View style={styles.formRow}>
                <Ionicons name="qr-code-outline" size={18} color="#FF9800" />
                <Text style={styles.formLabel}>Bipe {rotuloUnidade()}:</Text>
                <View style={styles.formInputBipeDisplay}>
                  <Text style={styles.formInputBipeText} numberOfLines={1}>
                    {codigoBarras || `Aguardando bipe ${rotuloUnidade()}...`}
                  </Text>
                </View>
              </View>
            )}

            {itemAtivoCompleto && (
              <View style={styles.itemCompletoBox}>
                <Ionicons
                  name="checkmark-done-circle"
                  size={22}
                  color="#2E7D32"
                />
                <Text style={styles.itemCompletoText}>
                  Item 100% bipado ({itemAtivo.BIPADO}/{itemAtivo.QTD_BIPAR}{' '}
                  {itemAtivo.CODVOLORIG}). Avançando para o próximo item...
                </Text>
              </View>
            )}

            {!itemAtivoCompleto && (
              <TouchableOpacity
                style={styles.confirmarButton}
                activeOpacity={0.8}
                focusable={false}
                onPress={() => {
                  if (etapa === 'ENDERECO') confirmarEndereco();
                  else if (etapa === 'LOTE') confirmarLote();
                  else confirmarCodigo();
                }}
              >
                <Ionicons name="checkmark-circle" size={20} color="white" />
                <Text style={styles.confirmarButtonText}>
                  {etapa === 'CODIGO' ? 'Confirmar bipe' : 'Confirmar'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.proximoButton,
                !proximoItemHabilitado && styles.proximoButtonDisabled,
              ]}
              activeOpacity={0.8}
              focusable={false}
              disabled={!proximoItemHabilitado}
              onPress={handleProximoItem}
            >
              {avancando || autoAvancando ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <>
                  <Ionicons
                    name="arrow-forward-circle"
                    size={20}
                    color="white"
                  />
                  <Text style={styles.confirmarButtonText}>
                    Próximo Item
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </>
      )}

      {todosBipados && (
        <View style={styles.bipadosContainer}>
          <Ionicons name="checkmark-done-circle" size={20} color="#2E7D32" />
          <Text style={styles.bipadosText}>
            Todos os itens da tarefa foram bipados. Clique em Concluir.
          </Text>
        </View>
      )}

      <Modal
        visible={modalDestinoVisivel}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (statusDestino === 'VERIFICANDO') return;
          setModalDestinoVisivel(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Endereço de destino (doca)</Text>
            <Text style={styles.modalSubtitle}>
              Digite 6 dígitos (XX.XX.XX) — o endereço precisa estar livre
            </Text>

            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              maxLength={8}
              value={enderecoDestino}
              onChangeText={(t) => {
                const d = t.replace(/\D/g, '').slice(0, 6);
                const fmt = [d.slice(0, 2), d.slice(2, 4), d.slice(4, 6)]
                  .filter(Boolean)
                  .join('.');
                setEnderecoDestino(fmt);

                if (statusDestino !== 'IDLE') {
                  setStatusDestino('IDLE');
                  setDescrDestino('');
                  setErroVerificacao(null);
                }
              }}
              placeholder="00.00.00"
              autoFocus
              editable={statusDestino !== 'VERIFICANDO'}
            />

            {statusDestino === 'OCUPADO' && (
              <View style={styles.statusBoxOcupado}>
                <Ionicons name="close-circle" size={18} color="#C62828" />
                <Text style={styles.statusTextOcupado}>
                  Endereço OCUPADO
                  {descrDestino ? ` (${descrDestino})` : ''}. Digite outro.
                </Text>
              </View>
            )}

            {statusDestino === 'NAO_ENCONTRADO' && (
              <View style={styles.statusBoxOcupado}>
                <Ionicons name="alert-circle" size={18} color="#C62828" />
                <Text style={styles.statusTextOcupado}>
                  Endereço não encontrado na TGWEND. Digite outro.
                </Text>
              </View>
            )}

            {statusDestino === 'ERRO' && (
              <View style={styles.statusBoxOcupado}>
                <Ionicons name="alert-circle" size={18} color="#C62828" />
                <Text style={styles.statusTextOcupado}>
                  {erroVerificacao ||
                    'Falha ao verificar o endereço. Tente novamente.'}
                </Text>
              </View>
            )}

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalBtnCancel]}
                disabled={statusDestino === 'VERIFICANDO'}
                onPress={() => setModalDestinoVisivel(false)}
              >
                <Text style={styles.modalBtnText}>Cancelar</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnOk,
                  statusDestino === 'VERIFICANDO' && styles.modalBtnDisabled,
                ]}
                disabled={statusDestino === 'VERIFICANDO'}
                onPress={confirmarConclusao}
              >
                {statusDestino === 'VERIFICANDO' ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <>
                    <Ionicons
                      name="checkmark-done-circle"
                      size={18}
                      color="white"
                    />
                    <Text style={styles.modalBtnText}>  Confirmar</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },

  captureInput: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    left: -10,
    top: -10,
  },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    paddingTop: 38,
    backgroundColor: '#FF9800',
  },
  headerTitle: { fontSize: 16, fontWeight: 'bold', color: 'white' },

  acoesContainer: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFEBEE',
    gap: 8,
  },
  rejeitarButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#D32F2F',
    paddingVertical: 10,
    borderRadius: 8,
  },
  rejeitarButtonDisabled: {
    backgroundColor: '#BDBDBD',
  },
  concluirButtonTop: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#4CAF50',
    paddingVertical: 10,
    borderRadius: 8,
  },
  concluirButtonDisabled: {
    backgroundColor: '#BDBDBD',
  },
  acaoButtonText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 14,
    marginLeft: 6,
  },

  infoBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFF3E0',
  },
  infoCol: { flex: 1, paddingHorizontal: 2 },
  infoLabel: {
    fontSize: 10,
    color: '#E65100',
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  infoValue: { fontSize: 13, color: '#333', fontWeight: '700' },
  infoValueQtd: { color: '#FF9800' },

  itemInfoBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFF3E0',
    borderTopWidth: 1,
    borderTopColor: '#FFE0B2',
  },
  itemInfoCol: { flex: 1, paddingHorizontal: 2 },
  itemInfoColEndereco: { flex: 1.6 },
  itemInfoLabel: {
    fontSize: 10,
    color: '#E65100',
    fontWeight: '600',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  itemInfoValue: { fontSize: 13, color: '#333', fontWeight: '700' },

  descricaoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFF8E1',
    borderTopWidth: 1,
    borderTopColor: '#FFE0B2',
    gap: 8,
  },
  descricaoText: {
    flex: 1,
    fontSize: 13,
    color: '#4E342E',
    fontWeight: '600',
  },

  formContainer: {
    backgroundColor: 'white',
    marginHorizontal: 8,
    marginVertical: 8,
    borderRadius: 8,
    padding: 10,
    elevation: 3,
    borderWidth: 2,
    borderColor: '#FF9800',
  },
  etapaHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#FFE0B2',
  },
  etapaLabel: {
    fontSize: 11,
    color: '#E65100',
    fontWeight: '600',
  },
  etapaNome: {
    fontSize: 13,
    color: '#FF9800',
    fontWeight: 'bold',
  },
  formRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  formLabel: {
    fontSize: 13,
    color: '#333',
    fontWeight: '600',
    marginLeft: 6,
    width: 88,
  },
  formInputLote: {
    flex: 1,
    fontSize: 15,
    color: '#333',
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: '#FFF3E0',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FF9800',
    fontWeight: '500',
  },
  formInputBipeDisplay: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: '#E8F5E9',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#4CAF50',
    justifyContent: 'center',
  },
  formInputBipeText: {
    fontSize: 15,
    color: '#333',
    fontWeight: '500',
  },
  confirmarButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#4CAF50',
    paddingVertical: 12,
    borderRadius: 8,
    marginTop: 4,
  },
  confirmarButtonText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 15,
    marginLeft: 6,
  },

  proximoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1976D2',
    paddingVertical: 12,
    borderRadius: 8,
    marginTop: 8,
  },
  proximoButtonDisabled: {
    backgroundColor: '#BDBDBD',
  },

  itemCompletoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    borderWidth: 1,
    borderColor: '#2E7D32',
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 4,
    gap: 8,
  },
  itemCompletoText: {
    color: '#2E7D32',
    fontWeight: '600',
    fontSize: 13,
    flex: 1,
  },

  bipadosContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    borderWidth: 1,
    borderColor: '#2E7D32',
    borderRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginHorizontal: 8,
    marginBottom: 8,
    gap: 8,
  },
  bipadosText: {
    color: '#2E7D32',
    fontWeight: '600',
    fontSize: 13,
    flex: 1,
  },

  waitingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
  },
  waitingTitle: {
    marginTop: 20,
    fontSize: 16,
    fontWeight: 'bold',
    color: '#E65100',
    textAlign: 'center',
  },
  waitingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
    lineHeight: 22,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 20,
    width: '100%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 4,
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#666',
    marginBottom: 12,
  },
  modalInput: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#333',
    textAlign: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderWidth: 2,
    borderColor: '#FF9800',
    borderRadius: 8,
    backgroundColor: '#FFF3E0',
    marginBottom: 12,
  },

  statusBoxOcupado: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFEBEE',
    borderWidth: 1,
    borderColor: '#D32F2F',
    borderRadius: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 12,
    gap: 6,
  },
  statusTextOcupado: {
    color: '#C62828',
    fontWeight: '600',
    fontSize: 13,
    flex: 1,
  },

  modalButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  modalBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 8,
  },
  modalBtnCancel: {
    backgroundColor: '#9E9E9E',
  },
  modalBtnOk: {
    backgroundColor: '#4CAF50',
  },
  modalBtnDisabled: {
    backgroundColor: '#BDBDBD',
  },
  modalBtnText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 15,
  },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { marginTop: 12, color: '#666', fontSize: 14 },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  errorText: {
    color: '#D32F2F',
    marginTop: 10,
    fontSize: 14,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 15,
    backgroundColor: '#FF9800',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: { color: 'white', fontWeight: 'bold', fontSize: 14 },
});