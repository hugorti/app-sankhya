// app/separacao.tsx

import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
} from 'react-native';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { queryJson, registerUserActivity } from '@/services/api';
import { useSession } from '@/hooks/useSession';
import { Ionicons } from '@expo/vector-icons';

interface ItemDisponivel {
  NUTAREFA: number;
  SEQUENCIA: number;
  NUNOTA: number;
  OC: number;
  CODPROD: number;
  DESCRPROD: string;
  REFERENCIA: string;
  CONTROLE: string;
  CODENDORIGEM: number;
  ENDORIG: string;
  CODENDDESTINO: number;
  ENDDESTINO: string;
  QTD_BIPAR: number;
  ESTOQUE: number;
  SAIDASPEND: number;
  CODUSU: number | null;
  NOMEUSU: string;
  COD_SITUACAO: number;
  BLOQUEADO: number;
  PRIORIDADE: number;
}

interface ItemEmExecucao {
  NUTAREFA: number;
  SEQUENCIA: number;
  NUNOTA: number;
  OC: number;
}

// ============================================================
// Se o usuário tiver QUALQUER item em SITUACAO='E' vinculado a
// ele, ele é OBRIGADO a finalizar (F) ou rejeitar (voltar p/ A
// e limpar CODUSUEXEC) antes de pegar outro.
// ============================================================
const SQL_ITEM_EM_EXECUCAO = (usuarioLogado: string) => `
  SELECT TOP 1
      ITT.NUTAREFA,
      ITT.SEQUENCIA,
      ISNULL(TSEP.NUNOTA, 0)       AS NUNOTA,
      ISNULL(TSEP.ORDEMCARGA, 0)   AS OC
  FROM SANKHYA.TGWITT ITT
  INNER JOIN SANKHYA.TGWSEP TSEP
      ON TSEP.NUTAREFA = ITT.NUTAREFA
  WHERE ITT.SITUACAO = 'E'
    AND ITT.CODUSUEXEC = (
        SELECT CODUSU FROM SANKHYA.TSIUSU
        WHERE NOMEUSU = '${usuarioLogado}'
    )
  ORDER BY ITT.NUTAREFA DESC, ITT.SEQUENCIA ASC
`;

async function buscarItemEmExecucaoDoUsuario(
  usuarioLogado: string
): Promise<ItemEmExecucao | null> {
  const result = await queryJson('DbExplorerSP.executeQuery', {
    sql: SQL_ITEM_EM_EXECUCAO(usuarioLogado),
  });
  const rows: any[] = result?.rows ?? [];
  if (rows.length === 0) return null;
  return {
    NUTAREFA: Number(rows[0][0]) || 0,
    SEQUENCIA: Number(rows[0][1]) || 0,
    NUNOTA: Number(rows[0][2]) || 0,
    OC: Number(rows[0][3]) || 0,
  };
}

// ============================================================
// Lista itens DISPONÍVEIS (SITUACAO='A' e sem usuário)
// de TODAS as tarefas, com priorização por usuário.
// ============================================================
const SQL_LISTA_ITENS_DISPONIVEIS = (usuarioLogado: string) => `
  WITH BASE AS (
      SELECT
          ITT.NUTAREFA,
          ITT.SEQUENCIA,
          ISNULL(TSEP.NUNOTA, 0)                 AS NUNOTA,
          ISNULL(TSEP.ORDEMCARGA, 0)             AS OC,
          ITT.CODPROD,
          ISNULL(P.DESCRPROD, '')                AS DESCRPROD,
          ISNULL(P.REFERENCIA, '')               AS REFERENCIA,
          ISNULL(ITT.CONTROLE, '')               AS CONTROLE,
          ITT.CODENDORIGEM,
          ISNULL(ENDORIG.ENDERECO, '')           AS ENDORIG,
          ISNULL(ITT.CODENDDESTINO, 0)           AS CODENDDESTINO,
          ISNULL(ENDDEST.ENDERECO, '')           AS ENDDESTINO,
          ISNULL(ITT.QTDORIG, 0)                 AS QTD_BIPAR,
          ISNULL(EST.ESTOQUE, 0)                 AS ESTOQUE,
          ISNULL(EST.SAIDASPEND, 0)              AS SAIDASPEND,
          ITT.CODUSUEXEC                         AS CODUSU,
          ISNULL(USUEXEC.NOMEUSU, '')            AS NOMEUSU,
          TSEP.SITUACAO                          AS COD_SITUACAO,
          CASE
              WHEN EST.CODEND IS NULL THEN 1
              WHEN ISNULL(ITT.QTDORIG, 0) > ISNULL(EST.ESTOQUE, 0) THEN 1
              ELSE 0
          END AS BLOQUEADO,
          CASE
              WHEN ITT.CODUSUEXEC = (
                  SELECT CODUSU FROM SANKHYA.TSIUSU
                  WHERE NOMEUSU = '${usuarioLogado}'
              ) AND TSEP.SITUACAO = 2 THEN 0
              WHEN ITT.CODUSUEXEC = (
                  SELECT CODUSU FROM SANKHYA.TSIUSU
                  WHERE NOMEUSU = '${usuarioLogado}'
              ) THEN 1
              WHEN ITT.CODUSUEXEC IS NULL THEN 2
              ELSE 99
          END AS PRIORIDADE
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
      LEFT JOIN SANKHYA.TGWEND ENDDEST
          ON ENDDEST.CODEND = ITT.CODENDDESTINO
      LEFT JOIN SANKHYA.TSIUSU USUEXEC
          ON USUEXEC.CODUSU = ITT.CODUSUEXEC
      WHERE
          SUBSTRING(ENDDEST.ENDERECO, 1, 5) = '03.70'
          AND TSEP.NUNOTA IS NOT NULL
          AND TSEP.SITUACAO IN (1, 2)
          AND ITT.SITUACAO = 'A'
          AND ISNULL(ITT.CODUSUEXEC, 0) = 0
  )
  SELECT
      NUTAREFA,
      SEQUENCIA,
      NUNOTA,
      OC,
      CODPROD,
      DESCRPROD,
      REFERENCIA,
      CONTROLE,
      CODENDORIGEM,
      ENDORIG,
      CODENDDESTINO,
      ENDDESTINO,
      QTD_BIPAR,
      ESTOQUE,
      SAIDASPEND,
      CODUSU,
      NOMEUSU,
      COD_SITUACAO,
      BLOQUEADO,
      PRIORIDADE
  FROM BASE
  WHERE PRIORIDADE < 99
  ORDER BY
      PRIORIDADE ASC,
      NUTAREFA DESC,
      SEQUENCIA ASC
`;

export default function SeparacaoScreen() {
  const { session, loading: sessionLoading } = useSession();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [semTarefasElegiveis, setSemTarefasElegiveis] = useState(false);

  const buscarSeparacoes = useCallback(async () => {
    if (!session?.username) {
      setError('Sessão não disponível');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      setSemTarefasElegiveis(false);

      const usuarioLogado = session.username.replace(/'/g, "''");

      // ==========================================================
      // 🔒 PRÉ-CHECK OBRIGATÓRIO:
      // Se o usuário tem QUALQUER TGWITT em SITUACAO='E' com
      // CODUSUEXEC = ele, ele SÓ pode ir para essa tarefa/sequência.
      // Precisa finalizar (F) ou rejeitar (A + NULL) para liberar.
      // ==========================================================
      const emExecucao = await buscarItemEmExecucaoDoUsuario(usuarioLogado);

      if (emExecucao) {
        console.log(
          `🔒 ${session.username} tem item em execução: ` +
            `NUTAREFA ${emExecucao.NUTAREFA} / SEQ ${emExecucao.SEQUENCIA}. ` +
            `Redirecionando para retomar.`
        );

        router.replace({
          pathname: '/separacaoItem',
          params: {
            nutarefa: String(emExecucao.NUTAREFA),
            sequencia: String(emExecucao.SEQUENCIA),
            nunota: String(emExecucao.NUNOTA),
            ordemCarga: String(emExecucao.OC),
          },
        });
        return;
      }

      // ==========================================================
      // Fluxo normal: sem item em execução → lista itens disponíveis
      // ==========================================================
      const result = await queryJson('DbExplorerSP.executeQuery', {
        sql: SQL_LISTA_ITENS_DISPONIVEIS(usuarioLogado),
      });

      const rows: any[] = result?.rows ?? [];

      if (rows.length === 0) {
        setSemTarefasElegiveis(true);
        return;
      }

      const itens: ItemDisponivel[] = rows.map((row) => ({
        NUTAREFA: Number(row[0]) || 0,
        SEQUENCIA: Number(row[1]) || 0,
        NUNOTA: Number(row[2]) || 0,
        OC: Number(row[3]) || 0,
        CODPROD: Number(row[4]) || 0,
        DESCRPROD: row[5] || '',
        REFERENCIA: row[6] || '',
        CONTROLE: row[7] || '',
        CODENDORIGEM: Number(row[8]) || 0,
        ENDORIG: row[9] || '',
        CODENDDESTINO: Number(row[10]) || 0,
        ENDDESTINO: row[11] || '',
        QTD_BIPAR: Number(row[12]) || 0,
        ESTOQUE: Number(row[13]) || 0,
        SAIDASPEND: Number(row[14]) || 0,
        CODUSU: row[15] === null ? null : Number(row[15]),
        NOMEUSU: row[16] || '',
        COD_SITUACAO: Number(row[17]) || -1,
        BLOQUEADO: Number(row[18]) || 0,
        PRIORIDADE: Number(row[19]) || 99,
      }));

      const elegivel = itens.find((i) => i.BLOQUEADO === 0);

      if (elegivel) {
        router.replace({
          pathname: '/separacaoItem',
          params: {
            nutarefa: String(elegivel.NUTAREFA),
            sequencia: String(elegivel.SEQUENCIA),
            nunota: String(elegivel.NUNOTA),
            ordemCarga: String(elegivel.OC),
          },
        });
        return;
      }

      const bloqueado = itens.find((i) => i.BLOQUEADO === 1);

      if (bloqueado) {
        Alert.alert(
          'Estoque insuficiente',
          `Não é possível separar o item Ref ${bloqueado.REFERENCIA} / Lote ${bloqueado.CONTROLE} ` +
            `(tarefa ${bloqueado.NUTAREFA} / seq ${bloqueado.SEQUENCIA}).\n\n` +
            `Estoque atual: ${bloqueado.ESTOQUE}\n` +
            `Saída pendente: ${bloqueado.SAIDASPEND}\n\n` +
            `Faça um ressuprimento ou ajuste de estoque.`,
          [
            {
              text: 'Voltar',
              onPress: () => router.replace('/(tabs)'),
            },
          ]
        );
        return;
      }

      setSemTarefasElegiveis(true);
    } catch (err) {
      console.error('❌ Erro na consulta:', err);
      setError(
        err instanceof Error ? err.message : 'Erro ao buscar separações'
      );
    } finally {
      setLoading(false);
    }
  }, [session?.username, router]);

  // ⬇️ Só executa quando o useSession terminou de carregar
  useEffect(() => {
    if (sessionLoading) return;

    if (!session?.username) {
      setError('Sessão não disponível');
      setLoading(false);
      return;
    }

    buscarSeparacoes();
  }, [sessionLoading, session?.username, buscarSeparacoes]);

  const handleVoltar = () => {
    registerUserActivity();
    router.replace('/(tabs)');
  };

  const carregandoGeral = sessionLoading || loading;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity activeOpacity={0.7} onPress={handleVoltar}>
          <Ionicons name="arrow-back" size={24} color="white" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Separação</Text>
        <TouchableOpacity activeOpacity={0.7} onPress={handleVoltar}>
          <Ionicons name="home-outline" size={23} color="white" />
        </TouchableOpacity>
      </View>

      {carregandoGeral ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#FF9800" />
          <Text style={styles.loadingText}>Buscando próximo item...</Text>
        </View>
      ) : error ? (
        <View style={styles.errorContainer}>
          <Ionicons name="warning" size={40} color="#D32F2F" />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            activeOpacity={0.7}
            onPress={handleVoltar}
          >
            <Text style={styles.retryButtonText}>Voltar para início</Text>
          </TouchableOpacity>
        </View>
      ) : semTarefasElegiveis ? (
        <View style={styles.emptyContainer}>
          <Ionicons name="folder-open-outline" size={48} color="#999" />
          <Text style={styles.emptyText}>
            Nenhum item disponível para separação no momento.
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            activeOpacity={0.7}
            onPress={handleVoltar}
          >
            <Text style={styles.retryButtonText}>Voltar para início</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#FF9800" />
          <Text style={styles.loadingText}>Abrindo item...</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FF9800',
    paddingTop: 38,
  },
  headerTitle: { fontSize: 17, fontWeight: 'bold', color: 'white' },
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
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30,
  },
  emptyText: {
    marginTop: 15,
    color: '#666',
    fontSize: 15,
    textAlign: 'center',
  },
});