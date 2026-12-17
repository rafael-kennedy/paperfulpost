from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from typing import cast






T = TypeVar("T", bound="SignatureRequestSigner")



@_attrs_define
class SignatureRequestSigner:
    """ 
        Attributes:
            name_hmac (None | str):
            address_hmac (None | str):
     """

    name_hmac: None | str
    address_hmac: None | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        name_hmac: None | str
        name_hmac = self.name_hmac

        address_hmac: None | str
        address_hmac = self.address_hmac


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "name_hmac": name_hmac,
            "address_hmac": address_hmac,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        def _parse_name_hmac(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        name_hmac = _parse_name_hmac(d.pop("name_hmac"))


        def _parse_address_hmac(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        address_hmac = _parse_address_hmac(d.pop("address_hmac"))


        signature_request_signer = cls(
            name_hmac=name_hmac,
            address_hmac=address_hmac,
        )


        signature_request_signer.additional_properties = d
        return signature_request_signer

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
