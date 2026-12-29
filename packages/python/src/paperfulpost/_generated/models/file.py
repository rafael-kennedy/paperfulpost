from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.file_object import FileObject
from ..models.file_purpose import FilePurpose
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata





T = TypeVar("T", bound="File")



@_attrs_define
class File:
    """ 
        Attributes:
            id (str):
            object_ (FileObject):
            livemode (bool):
            created (str):
            purpose (FilePurpose):
            size (int):
            page_count (int):
            deleted (bool):
            metadata (Metadata): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data. On
                signature requests, top-level string values can be filtered on.
     """

    id: str
    object_: FileObject
    livemode: bool
    created: str
    purpose: FilePurpose
    size: int
    page_count: int
    deleted: bool
    metadata: Metadata
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        id = self.id

        object_ = self.object_.value

        livemode = self.livemode

        created = self.created

        purpose = self.purpose.value

        size = self.size

        page_count = self.page_count

        deleted = self.deleted

        metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "object": object_,
            "livemode": livemode,
            "created": created,
            "purpose": purpose,
            "size": size,
            "page_count": page_count,
            "deleted": deleted,
            "metadata": metadata,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        d = dict(src_dict)
        id = d.pop("id")

        object_ = FileObject(d.pop("object"))




        livemode = d.pop("livemode")

        created = d.pop("created")

        purpose = FilePurpose(d.pop("purpose"))




        size = d.pop("size")

        page_count = d.pop("page_count")

        deleted = d.pop("deleted")

        metadata = Metadata.from_dict(d.pop("metadata"))




        file = cls(
            id=id,
            object_=object_,
            livemode=livemode,
            created=created,
            purpose=purpose,
            size=size,
            page_count=page_count,
            deleted=deleted,
            metadata=metadata,
        )


        file.additional_properties = d
        return file

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
