from enum import Enum

class FilePurpose(str, Enum):
    DOCUMENT = "document"
    SCAN = "scan"

    def __str__(self) -> str:
        return str(self.value)
