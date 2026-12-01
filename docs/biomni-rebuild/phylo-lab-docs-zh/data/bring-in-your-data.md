# 导入你的数据

> 通过浏览器直传、大文件分片、文件夹上传或云存储连接将科研数据带入 BioAgent

## 支持的导入通道

1. **浏览器直传与自动分片**：单文件 ≤50MB 走直传，大文件自动切分并支持服务端分片落盘与续传。
2. **云存储连接器**：支持接入 S3 / 对象存储桶并按路径或链接导入（详见[云存储](/docs/features/cloud-storage)）。
3. **支持的主要科研格式**：表格（CSV/TSV/XLSX）、文档（PDF/DOCX/PPTX）、测序与组学（FASTQ/BAM/VCF/BED/H5AD/FASTA）、化学结构（MOL/SDF/MOL2/PDB/CIF/PDBQT/SMI/XYZ/KET/RXN/CDXML/CML）与图像（PNG/JPG/SVG/TIFF）。

上传后的文件归属于所选项目，可在多个任务间复用而无需重复上传。
