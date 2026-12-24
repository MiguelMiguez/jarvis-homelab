import { BrainCircuit } from 'lucide-react';
import { Card } from '../../../components/Card';
import { EmptyState } from '../../../components/EmptyState';
import { Table, type TableColumn } from '../../../components/Table';
import type { OllamaSection as OllamaSectionData, RunningModel } from '../../../interfaces';
import { formatBytes, formatDateTime, formatRelative } from '../../../utils/format';
import { UnavailableNotice } from './UnavailableNotice';

const COLUMNS: TableColumn<RunningModel>[] = [
  { field: 'id', headerName: 'Modelo', flex: 1.4, minWidth: 140, mono: true, ellipsis: true },
  {
    field: 'sizeBytes',
    headerName: 'Tamaño',
    minWidth: 110,
    align: 'right',
    hideBelow: 'sm',
    valueGetter: (row) => formatBytes(row.sizeBytes),
  },
  { field: 'vramBytes', headerName: 'VRAM', minWidth: 110, align: 'right', valueGetter: (row) => formatBytes(row.vramBytes) },
  {
    field: 'expiresAt',
    headerName: 'Se descarga',
    minWidth: 150,
    hideBelow: 'sm',
    renderCell: (row) =>
      row.expiresAt ? (
        <time dateTime={row.expiresAt} title={formatDateTime(row.expiresAt)}>
          {formatRelative(row.expiresAt)}
        </time>
      ) : (
        '—'
      ),
  },
];

export const OllamaSection = ({ ollama }: { ollama: OllamaSectionData }) => (
  <Card title="Modelos cargados" subtitle="Ollama /api/ps" headingLevel={2}>
    {!ollama.available ? (
      <UnavailableNotice subject="Ollama" reason={ollama.reason} />
    ) : ollama.loadedModels.length === 0 ? (
      <EmptyState
        size="sm"
        icon={BrainCircuit}
        title="Ningún modelo en memoria"
        description="Ollama carga el modelo con el primer pedido y lo descarga tras el keep-alive."
      />
    ) : (
      <Table
        ariaLabel="Modelos cargados en Ollama"
        rows={ollama.loadedModels}
        columns={COLUMNS}
        density="compact"
        search={{ placeholder: 'Buscar modelo…' }}
      />
    )}
  </Card>
);
