from enum import StrEnum

class FilePurpose(StrEnum):
    DOCUMENT = "document"
    SCAN = "scan"

    def __str__(self) -> str:
        return str(self.value)
